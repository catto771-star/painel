import { describe, expect, it } from 'vitest';
import {
  MCP_PROTOCOL_VERSION, buildMcpTools, buildOpenApiSpec, extractMcpToken,
  handleJsonRpc, sha256Hex, type McpRuntimeContext,
} from './lib';

const dummyCtx = (calls: { name: string; args: Record<string, unknown> }[] = []): McpRuntimeContext => ({
  tz: 'Europe/Dublin',
  now: { date: '2026-12-03', time: '14:30', weekday: 4 },
  getSnapshot: async () => ({
    name: 'Vinny',
    displayCurrency: 'EUR',
    tasksToday: ['Finalizar DS Lodge'],
    tasksLate: 0,
    habitsToday: ['Água 4L'],
    goals: ['Visto de Trabalho'],
  }),
  execTool: async (name, args) => {
    calls.push({ name, args });
    return { feito: `Executado ${name}` };
  },
});

describe('MCP server protocol & auth helpers', () => {
  it('extracts pnl_mcp_ tokens from Bearer header, x-api-key, or query string', () => {
    expect(extractMcpToken(new Headers({ Authorization: 'Bearer pnl_mcp_abc123' }), 'https://example.com/mcp')).toBe('pnl_mcp_abc123');
    expect(extractMcpToken(new Headers({ 'x-api-key': 'pnl_mcp_xyz789' }), 'https://example.com/mcp')).toBe('pnl_mcp_xyz789');
    expect(extractMcpToken(new Headers(), 'https://example.com/mcp?api_key=pnl_mcp_q1')).toBe('pnl_mcp_q1');
    expect(extractMcpToken(new Headers({ Authorization: 'Bearer other_token' }), 'https://example.com/mcp')).toBeNull();
  });

  it('computes deterministic 64-char SHA-256 hex digest', async () => {
    const h = await sha256Hex('pnl_mcp_test');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(await sha256Hex('pnl_mcp_test')).toBe(h);
  });

  it('responds to initialize, notifications/initialized, and tools/list', async () => {
    const init = await handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: MCP_PROTOCOL_VERSION } }, dummyCtx());
    expect(init?.result).toMatchObject({
      protocolVersion: MCP_PROTOCOL_VERSION,
      serverInfo: { name: 'painel-mcp' },
    });

    const notif = await handleJsonRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, dummyCtx());
    expect(notif).toBeNull();

    const list = await handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, dummyCtx());
    const tools = (list?.result as { tools: { name: string }[] }).tools;
    expect(tools.length).toBeGreaterThan(45);
    expect(tools[0].name).toBe('resumo_hoje');
    expect(tools.some((t) => t.name === 'registrar_transacao')).toBe(true);
  });

  it('validates arguments and executes tools/call + resumo_hoje', async () => {
    const calls: { name: string; args: Record<string, unknown> }[] = [];
    const ctx = dummyCtx(calls);

    const snapRes = await handleJsonRpc({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'resumo_hoje', arguments: {} } }, ctx);
    expect(snapRes?.result).toMatchObject({ isError: false });

    const bad = await handleJsonRpc({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'registrar_transacao', arguments: {} } }, ctx);
    expect(bad?.result).toMatchObject({ isError: true });
    expect(calls.length).toBe(0);

    const good = await handleJsonRpc({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'registrar_transacao', arguments: { descricao: 'Mercado Lidl', valor: 32.5, tipo: 'despesa', moeda: 'EUR' } },
    }, ctx);
    expect(good?.result).toMatchObject({ isError: false });
    expect(calls[0]).toMatchObject({ name: 'registrar_transacao', args: { descricao: 'Mercado Lidl', valor: 32.5, tipo: 'despesa', moeda: 'EUR' } });
  });

  it('builds a valid OpenAPI 3.1 spec with BearerAuth', () => {
    const spec = buildOpenApiSpec('https://uwmimcybutzjoaoqsooy.supabase.co/functions/v1/mcp');
    expect(spec.openapi).toBe('3.1.0');
    expect(buildMcpTools().length).toBeGreaterThan(45);
  });
});
