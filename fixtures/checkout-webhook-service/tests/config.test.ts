import assert from "node:assert/strict";
import test from "node:test";
import { loadConfig } from "../src/config.js";

const required = {
  PAYMENT_API_URL: "https://payments.test",
  PAYMENT_API_KEY: "key",
  WEBHOOK_SECRET: "secret"
};

test("loads defaults", () => {
  const config = loadConfig(required);
  assert.equal(config.checkoutTaxRate, 0.2);
  assert.equal(config.maxCheckoutCents, 100000);
});

test("requires payment credentials", () => {
  assert.throws(() => loadConfig({}), /PAYMENT_API_URL/);
});
