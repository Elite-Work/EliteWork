/**
 * OpenAPI audit: webhooks route group (Issue #248)
 *
 * Verifies that every live webhook endpoint exposed by the backend
 * (`POST /webhooks`, `GET /webhooks`, `DELETE /webhooks/{id}`,
 * `POST /webhooks/inbound/{provider}`) is fully documented in
 * `backend/src/docs/openapi.yaml` with:
 *
 *  - Correct HTTP method(s) registered for each path
 *  - `bearerAuth` security requirement on authenticated endpoints
 *  - 401 response documented on authenticated endpoints
 *  - Correct request / response schema references
 *  - Webhook-specific schema components in `components/schemas`
 *
 * These tests run against the parsed YAML spec in-process; no server
 * is started.  They complement `openapi.drift.test.ts` (path coverage)
 * and `openapi.docs.test.ts` (operation-level coverage) by going deeper
 * into the webhook-specific contract.
 */

import fs from "fs";
import path from "path";
import YAML from "yamljs";

const SPEC_PATH = path.resolve(__dirname, "../docs/openapi.yaml");

type SchemaObject = {
  type?: string;
  format?: string;
  properties?: Record<string, SchemaObject>;
  required?: string[];
  items?: SchemaObject;
  $ref?: string;
  oneOf?: SchemaObject[];
  minItems?: number;
  additionalProperties?: boolean | SchemaObject;
  nullable?: boolean;
};

type Operation = {
  tags?: string[];
  summary?: string;
  description?: string;
  security?: Array<Record<string, unknown>>;
  parameters?: Array<{ name?: string; in?: string; required?: boolean; schema?: SchemaObject; $ref?: string }>;
  requestBody?: {
    required?: boolean;
    content?: Record<string, { schema?: SchemaObject }>;
  };
  responses?: Record<string, { description?: string; content?: Record<string, { schema?: SchemaObject }> }>;
};

type PathItem = Partial<Record<"get" | "post" | "put" | "patch" | "delete", Operation>>;

type OpenApiSpec = {
  tags?: Array<{ name: string; description?: string }>;
  paths: Record<string, PathItem>;
  components: {
    schemas: Record<string, SchemaObject>;
    securitySchemes: Record<string, unknown>;
  };
};

let spec: OpenApiSpec;

beforeAll(() => {
  expect(fs.existsSync(SPEC_PATH)).toBe(true);
  spec = YAML.load(SPEC_PATH) as OpenApiSpec;
  expect(spec).toBeDefined();
  expect(spec.paths).toBeDefined();
});

// ── Webhooks tag ─────────────────────────────────────────────────────────────

describe("Webhooks tag", () => {
  it("declares a Webhooks tag in the global tags list", () => {
    expect(spec.tags).toBeDefined();
    const webhooksTag = spec.tags?.find((t) => t.name === "Webhooks");
    expect(webhooksTag).toBeDefined();
  });
});

// ── POST /webhooks ────────────────────────────────────────────────────────────

describe("POST /webhooks", () => {
  let op: Operation;

  beforeAll(() => {
    op = spec.paths["/webhooks"]?.post as Operation;
    expect(op).toBeDefined();
  });

  it("is tagged Webhooks", () => {
    expect(op.tags).toContain("Webhooks");
  });

  it("has a summary", () => {
    expect(op.summary).toBeTruthy();
  });

  it("requires bearerAuth security", () => {
    expect(op.security).toBeDefined();
    const hasBearerAuth = op.security!.some((s) => "bearerAuth" in s);
    expect(hasBearerAuth).toBe(true);
  });

  it("has a required JSON request body", () => {
    expect(op.requestBody).toBeDefined();
    expect(op.requestBody!.required).toBe(true);
    expect(op.requestBody!.content?.["application/json"]).toBeDefined();
  });

  it("request body references WebhookCreateRequest schema", () => {
    const schema = op.requestBody!.content!["application/json"].schema;
    expect(schema?.$ref).toBe("#/components/schemas/WebhookCreateRequest");
  });

  it("documents a 201 response with WebhookCreatedResponse schema", () => {
    const r = op.responses?.["201"];
    expect(r).toBeDefined();
    expect(r!.content?.["application/json"]?.schema?.$ref).toBe(
      "#/components/schemas/WebhookCreatedResponse",
    );
  });

  it("documents a 400 response for validation failure", () => {
    expect(op.responses?.["400"]).toBeDefined();
  });

  it("documents a 401 response", () => {
    expect(op.responses?.["401"]).toBeDefined();
  });

  it("documents a 500 response", () => {
    expect(op.responses?.["500"]).toBeDefined();
  });
});

// ── GET /webhooks ─────────────────────────────────────────────────────────────

describe("GET /webhooks", () => {
  let op: Operation;

  beforeAll(() => {
    op = spec.paths["/webhooks"]?.get as Operation;
    expect(op).toBeDefined();
  });

  it("is tagged Webhooks", () => {
    expect(op.tags).toContain("Webhooks");
  });

  it("has a summary", () => {
    expect(op.summary).toBeTruthy();
  });

  it("requires bearerAuth security", () => {
    expect(op.security).toBeDefined();
    const hasBearerAuth = op.security!.some((s) => "bearerAuth" in s);
    expect(hasBearerAuth).toBe(true);
  });

  it("documents a 200 response with WebhookListResponse schema", () => {
    const r = op.responses?.["200"];
    expect(r).toBeDefined();
    expect(r!.content?.["application/json"]?.schema?.$ref).toBe(
      "#/components/schemas/WebhookListResponse",
    );
  });

  it("documents a 401 response", () => {
    expect(op.responses?.["401"]).toBeDefined();
  });

  it("documents a 500 response", () => {
    expect(op.responses?.["500"]).toBeDefined();
  });
});

// ── DELETE /webhooks/{id} ─────────────────────────────────────────────────────

describe("DELETE /webhooks/{id}", () => {
  let op: Operation;

  beforeAll(() => {
    op = spec.paths["/webhooks/{id}"]?.delete as Operation;
    expect(op).toBeDefined();
  });

  it("is tagged Webhooks", () => {
    expect(op.tags).toContain("Webhooks");
  });

  it("has a summary", () => {
    expect(op.summary).toBeTruthy();
  });

  it("requires bearerAuth security", () => {
    expect(op.security).toBeDefined();
    const hasBearerAuth = op.security!.some((s) => "bearerAuth" in s);
    expect(hasBearerAuth).toBe(true);
  });

  it("declares an integer path parameter named id", () => {
    expect(op.parameters).toBeDefined();
    const idParam = op.parameters!.find((p) => p.name === "id" && p.in === "path");
    expect(idParam).toBeDefined();
    expect(idParam!.required).toBe(true);
    expect(idParam!.schema?.type).toBe("integer");
  });

  it("documents a 200 success response", () => {
    expect(op.responses?.["200"]).toBeDefined();
  });

  it("200 response body includes a message field", () => {
    const schema = op.responses?.["200"]?.content?.["application/json"]?.schema;
    expect(schema).toBeDefined();
    expect(schema!.properties?.message).toBeDefined();
  });

  it("documents a 401 response", () => {
    expect(op.responses?.["401"]).toBeDefined();
  });

  it("documents a 403 response for ownership violation", () => {
    expect(op.responses?.["403"]).toBeDefined();
  });

  it("documents a 404 response for unknown subscription", () => {
    expect(op.responses?.["404"]).toBeDefined();
  });

  it("documents a 500 response", () => {
    expect(op.responses?.["500"]).toBeDefined();
  });
});

// ── POST /webhooks/inbound/{provider} ────────────────────────────────────────

describe("POST /webhooks/inbound/{provider}", () => {
  let op: Operation;

  beforeAll(() => {
    op = spec.paths["/webhooks/inbound/{provider}"]?.post as Operation;
    expect(op).toBeDefined();
  });

  it("is tagged Webhooks", () => {
    expect(op.tags).toContain("Webhooks");
  });

  it("has a summary", () => {
    expect(op.summary).toBeTruthy();
  });

  it("declares a required path parameter named provider", () => {
    expect(op.parameters).toBeDefined();
    const providerParam = op.parameters!.find(
      (p) => p.name === "provider" && p.in === "path",
    );
    expect(providerParam).toBeDefined();
    expect(providerParam!.required).toBe(true);
  });

  it("accepts a JSON request body", () => {
    expect(op.requestBody).toBeDefined();
    expect(op.requestBody!.content?.["application/json"]).toBeDefined();
  });

  it("documents a 200 response for a handled payload", () => {
    const r = op.responses?.["200"];
    expect(r).toBeDefined();
    const schema = r!.content?.["application/json"]?.schema;
    expect(schema).toBeDefined();
    expect(schema!.properties?.status).toBeDefined();
    expect(schema!.properties?.handled).toBeDefined();
  });

  it("documents a 202 response when no handler is registered", () => {
    const r = op.responses?.["202"];
    expect(r).toBeDefined();
    const schema = r!.content?.["application/json"]?.schema;
    expect(schema).toBeDefined();
    expect(schema!.properties?.handled).toBeDefined();
  });

  it("documents a 401 response for signature failure", () => {
    expect(op.responses?.["401"]).toBeDefined();
  });

  it("documents a 500 response", () => {
    expect(op.responses?.["500"]).toBeDefined();
  });
});

// ── Schema components ─────────────────────────────────────────────────────────

describe("Webhook schema components", () => {
  it("defines WebhookCreateRequest schema", () => {
    const schema = spec.components.schemas["WebhookCreateRequest"];
    expect(schema).toBeDefined();
  });

  it("WebhookCreateRequest requires url and events, allows optional secret", () => {
    const schema = spec.components.schemas["WebhookCreateRequest"];
    expect(schema.required).toContain("url");
    expect(schema.required).toContain("events");
    expect(schema.required).not.toContain("secret");
    expect(schema.properties?.secret).toBeDefined();
  });

  it("WebhookCreateRequest url property has uri format", () => {
    const schema = spec.components.schemas["WebhookCreateRequest"];
    expect(schema.properties?.url?.format).toBe("uri");
  });

  it("WebhookCreateRequest events property is an array with minItems 1", () => {
    const schema = spec.components.schemas["WebhookCreateRequest"];
    expect(schema.properties?.events?.type).toBe("array");
    expect(schema.properties?.events?.minItems).toBe(1);
  });

  it("defines WebhookCreatedResponse schema", () => {
    const schema = spec.components.schemas["WebhookCreatedResponse"];
    expect(schema).toBeDefined();
  });

  it("WebhookCreatedResponse requires id, url, events, secret, isActive, createdAt", () => {
    const schema = spec.components.schemas["WebhookCreatedResponse"];
    for (const field of ["id", "url", "events", "secret", "isActive", "createdAt"]) {
      expect(schema.required).toContain(field);
    }
  });

  it("WebhookCreatedResponse id is an integer", () => {
    const schema = spec.components.schemas["WebhookCreatedResponse"];
    expect(schema.properties?.id?.type).toBe("integer");
  });

  it("WebhookCreatedResponse createdAt has date-time format", () => {
    const schema = spec.components.schemas["WebhookCreatedResponse"];
    expect(schema.properties?.createdAt?.format).toBe("date-time");
  });

  it("defines WebhookListResponse schema", () => {
    const schema = spec.components.schemas["WebhookListResponse"];
    expect(schema).toBeDefined();
  });

  it("WebhookListResponse requires webhooks as an array", () => {
    const schema = spec.components.schemas["WebhookListResponse"];
    expect(schema.required).toContain("webhooks");
    expect(schema.properties?.webhooks?.type).toBe("array");
  });

  it("WebhookListResponse webhooks items reference WebhookSummary", () => {
    const schema = spec.components.schemas["WebhookListResponse"];
    expect(schema.properties?.webhooks?.items?.$ref).toBe(
      "#/components/schemas/WebhookSummary",
    );
  });

  it("defines WebhookSummary schema", () => {
    const schema = spec.components.schemas["WebhookSummary"];
    expect(schema).toBeDefined();
  });

  it("WebhookSummary requires id, url, events, isActive, createdAt, updatedAt", () => {
    const schema = spec.components.schemas["WebhookSummary"];
    for (const field of ["id", "url", "events", "isActive", "createdAt", "updatedAt"]) {
      expect(schema.required).toContain(field);
    }
  });

  it("WebhookSummary does NOT include a secret field (secrets not returned on list)", () => {
    const schema = spec.components.schemas["WebhookSummary"];
    expect(schema.properties?.secret).toBeUndefined();
  });

  it("WebhookSummary updatedAt has date-time format", () => {
    const schema = spec.components.schemas["WebhookSummary"];
    expect(schema.properties?.updatedAt?.format).toBe("date-time");
  });
});

// ── Auth guard tests ──────────────────────────────────────────────────────────

import request from "supertest";
import { createApp } from "../app";

describe("Webhook endpoint auth guards", () => {
  it("POST /webhooks without auth returns 401", async () => {
    const app = createApp();
    const res = await request(app)
      .post("/webhooks")
      .send({ url: "https://example.com/hook", events: ["trade.created"] });
    expect(res.status).toBe(401);
  });

  it("GET /webhooks without auth returns 401", async () => {
    const app = createApp();
    const res = await request(app).get("/webhooks");
    expect(res.status).toBe(401);
  });

  it("DELETE /webhooks/:id without auth returns 401", async () => {
    const app = createApp();
    const res = await request(app).delete("/webhooks/1");
    expect(res.status).toBe(401);
  });
});
