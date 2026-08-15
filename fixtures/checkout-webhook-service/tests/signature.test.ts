import assert from "node:assert/strict";
import test from "node:test";
import { signPayload, verifySignature } from "../src/webhooks/signature.js";

test("verifies a signed payload", () => {
  const payload = "{\"id\":\"evt_1\"}";
  assert.equal(verifySignature(payload, signPayload(payload, "secret"), "secret"), true);
});

test("rejects a malformed signature", () => {
  assert.equal(verifySignature("payload", "not-hex", "secret"), false);
});
