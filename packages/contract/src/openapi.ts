import { OpenAPIHono } from "@hono/zod-openapi";
import { routes } from "./routes.ts";
import { CONTRACT_VERSION } from "./version.ts";

/** The contract as an OpenAPI document, built from the schemas. `openapi.json` is this, saved. */
export function buildOpenApi(): object {
  const app = new OpenAPIHono();
  app.openAPIRegistry.registerComponent("securitySchemes", "grant", {
    type: "http",
    scheme: "bearer",
    description: "A commons grant, made by a researcher for one study.",
  });
  for (const route of Object.values(routes)) {
    app.openAPIRegistry.registerPath(route);
  }
  const doc = app.getOpenAPI31Document({
    openapi: "3.1.0",
    info: {
      title: "Long Commons platform contract",
      version: CONTRACT_VERSION,
      description:
        "What a platform offers the Long Commons: worlds on request, seats for outside members, the record, and a clock for simulated worlds.",
    },
    security: [{ grant: [] }],
  });
  // Through JSON, so what's compared is exactly what's saved.
  return JSON.parse(JSON.stringify(doc));
}
