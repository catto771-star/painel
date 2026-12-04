// Browser-side key generation & SHA-256 hashing for Painel's MCP Connector (`mcp_api_keys`).

export interface McpKeyRow {
  id: string;
  label: string;
  key_prefix: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

const ALPHABET = '0123456789abcdef';

/** Generates a cryptographically random `pnl_mcp_...` token, its display prefix, and its SHA-256 hex hash. */
export async function generateMcpKey(): Promise<{ rawKey: string; keyPrefix: string; keyHash: string }> {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const randHex = Array.from(bytes).map((b) => ALPHABET[b >> 4] + ALPHABET[b & 15]).join('');
  const rawKey = `pnl_mcp_${randHex}`;
  const keyPrefix = `${rawKey.slice(0, 14)}…${rawKey.slice(-4)}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawKey));
  const keyHash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  return { rawKey, keyPrefix, keyHash };
}

export function mcpEndpointUrl(supabaseUrl: string): string {
  return `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/mcp`;
}
