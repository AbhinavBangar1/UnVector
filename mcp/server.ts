import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  createHttpApiFetcher,
  createUnVectorMcpServer,
} from "../apps/api/src/mcp/unvector-mcp.js";

async function main() {
  const server = createUnVectorMcpServer(createHttpApiFetcher());
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Failed to start UnVector MCP server:", err);
  process.exit(1);
});
