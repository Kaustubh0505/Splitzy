import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildMcp, type Grant } from "./index";
export async function withMcp<T>(
  grant: Grant,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const server = buildMcp(async () => grant),
    client = new Client({ name: "splitzy-agent", version: "0.3.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(a);
    await client.connect(b);
    return await fn(client);
  } finally {
    await client.close();
    await server.close();
  }
}
export async function mcpCall<T>(
  grant: Grant,
  name: string,
  args: Record<string, unknown>,
): Promise<T> {
  return withMcp(grant, async (client) => {
    const discovered = await client.listTools();
    if (!discovered.tools.some((t) => t.name === name))
      throw Error("MCP tool unavailable");
    const r = await client.callTool({ name, arguments: args });
    if (r.isError)
      throw Error("MCP operation failed. Check membership, scopes and input.");
    const text = (r.content as { type: string; text?: string }[]).find(
      (c) => c.type === "text",
    )?.text;
    if (!text) throw Error("MCP returned no data");
    return JSON.parse(text) as T;
  });
}
