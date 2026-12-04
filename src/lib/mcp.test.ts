import { describe, expect, it } from 'vitest';
import { generateMcpKey, mcpEndpointUrl } from './mcp';

describe('mcp client helpers', () => {
  it('generates high-entropy pnl_mcp_ keys with SHA-256 hash and safe prefix', async () => {
    const a = await generateMcpKey();
    const b = await generateMcpKey();
    expect(a.rawKey).toMatch(/^pnl_mcp_[0-9a-f]{48}$/);
    expect(a.rawKey).not.toBe(b.rawKey);
    expect(a.keyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.keyPrefix.startsWith('pnl_mcp_')).toBe(true);
    expect(a.keyPrefix.length).toBeLessThan(24);
  });

  it('builds the clean MCP function URL', () => {
    expect(mcpEndpointUrl('https://uwmimcybutzjoaoqsooy.supabase.co/')).toBe('https://uwmimcybutzjoaoqsooy.supabase.co/functions/v1/mcp');
  });
});
