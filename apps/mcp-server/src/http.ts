import express from "express";
import { rateLimit } from "express-rate-limit";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { buildMcp, tokenGrant } from "./index";
export function mcpHttp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "100kb" }));
  app.use(
    rateLimit({
      windowMs: 60000,
      limit: 60,
      standardHeaders: "draft-8",
      legacyHeaders: false,
    }),
  );
  app.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.headers.origin) {
      res.status(403).json({
        error:
          "MCP is a server-to-server endpoint; browser origins are not accepted.",
      });
      return;
    }
    if (!["127.0.0.1", "localhost", "[::1]"].includes(req.hostname)) {
      res.status(403).end();
      return;
    }
    next();
  });
  app.post("/mcp", async (req, res) => {
    const bearer = req.headers.authorization;
    const token =
      typeof bearer === "string" && bearer.startsWith("Bearer ")
        ? bearer.slice(7)
        : "";
    try {
      await tokenGrant(token);
    } catch {
      res.setHeader("WWW-Authenticate", 'Bearer realm="Splitzy MCP"');
      res.status(401).json({ error: "A valid Splitzy MCP token is required." });
      return;
    }
    const server = buildMcp(() => tokenGrant(token));
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent)
        res.status(500).json({ error: "MCP request failed." });
    }
  });
  app.all("/mcp", (_req, res) => res.status(405).end());
  return app;
}
