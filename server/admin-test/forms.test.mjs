import test from "node:test";
import assert from "node:assert/strict";
import { payload, schemas } from "../admin/forms.mjs";

test("profile schema exposes the provider protocol including Gemini", () => {
  const field = schemas.profile.find(item => item.key === "dialect");
  assert.ok(field, "dialect field is part of the profile form");
  assert.equal(field.default, "openai-compatible");
  assert.deepEqual(
    field.options.map(option => option[0]),
    ["openai-compatible", "deepseek", "gemini"],
  );
  assert.deepEqual(
    payload(schemas.profile, {
      name: "AnyRouter",
      baseUrl: "https://anyrouter.top/v1",
      defaultModel: "gemini-4-neon",
      apiKey: "secret",
      customHeaders: "",
      dialect: "gemini",
    }),
    {
      name: "AnyRouter",
      baseUrl: "https://anyrouter.top/v1",
      defaultModel: "gemini-4-neon",
      apiKey: "secret",
      dialect: "gemini",
    },
  );
});

test("profile edits omit masked secrets and write-only headers, new profiles require key", () => {
  assert.deepEqual(
    payload(
      schemas.profile,
      {
        name: "工作",
        baseUrl: "https://example.com/v1",
        defaultModel: "m",
        apiKey: "",
        customHeaders: "",
      },
      true,
    ),
    { name: "工作", baseUrl: "https://example.com/v1", defaultModel: "m" },
  );
  assert.throws(
    () =>
      payload(
        schemas.profile,
        { name: "x", baseUrl: "https://example.com", apiKey: "" },
        false,
      ),
    /密钥/,
  );
});
