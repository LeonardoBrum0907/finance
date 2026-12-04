import { describe, it } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { attachMcpHook, createMcpApp, isMcpPath } from "./mount.js";

describe("isMcpPath", () => {
  it("pega o MCP e as rotas do OAuth, não o resto do app", () => {
    for (const path of ["/mcp", "/mcp/", "/authorize?client_id=x", "/token", "/register", "/revoke", "/.well-known/oauth-authorization-server", "/.well-known/oauth-protected-resource/mcp"]) {
      assert.ok(isMcpPath(path), path);
    }
    for (const path of ["/api/transactions", "/", "/mcpx", "/tokens", "/health", "/.well-known/security.txt"]) {
      assert.ok(!isMcpPath(path), path);
    }
  });
});

// Pela rede de verdade: o inject do Fastify não captura o corpo depois do reply.hijack().
describe("Fastify + Express do MCP", () => {
  async function build() {
    const app = Fastify();
    attachMcpHook(app, createMcpApp());
    app.get("/health", async () => ({ status: "ok" }));
    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    return { app, url: (path: string) => `${address}${path}` };
  }

  it("o resto do app segue no Fastify", async () => {
    const { app, url } = await build();
    const res = await fetch(url("/health"));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: "ok" });
    await app.close();
  });

  it("publica os metadados do OAuth com os escopos de leitura e escrita", async () => {
    const { app, url } = await build();
    const res = await fetch(url("/.well-known/oauth-authorization-server"));
    assert.equal(res.status, 200);
    const body = (await res.json()) as { scopes_supported: string[]; token_endpoint: string };
    assert.deepEqual(body.scopes_supported, ["finance:read", "finance:write"]);
    assert.ok(body.token_endpoint.endsWith("/token"));
    await app.close();
  });

  it("/mcp sem chave responde 401 com o endereço dos metadados", async () => {
    const { app, url } = await build();
    const res = await fetch(url("/mcp"), {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(res.status, 401);
    assert.match(res.headers.get("www-authenticate") ?? "", /oauth-protected-resource\/mcp/);
    await app.close();
  });
});
