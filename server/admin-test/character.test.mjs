import test from "node:test";
import assert from "node:assert/strict";
import { payload, schemas } from "../admin/forms.mjs";
test("character may be created without a model and generation parameters remain numeric", () => {
  const p = payload(schemas.character, {
    name: "林晚",
    llmProfileId: "",
    contextLimit: "128000",
    generation: '{"temperature":0.7}',
    relationships: "{}",
    memoryEnabled: true,
  });
  assert.equal(p.llmProfileId, null);
  assert.equal(p.generation.temperature, 0.7);
  assert.throws(
    () =>
      payload(schemas.character, {
        name: "林晚",
        contextLimit: "128000",
        generation: '{"max_tokens":1.5}',
        relationships: "{}",
      }),
    /无效生成参数/,
  );
});
