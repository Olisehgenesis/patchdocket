import assert from "node:assert/strict";
import test from "node:test";
import type { CheckoutService } from "../src/checkout/service.js";
import { Routes } from "../src/server/routes.js";
import type { WebhookHandler } from "../src/webhooks/handler.js";

test("maps checkout creation to HTTP 201", async () => {
  const checkout = {
    createCheckout: async () => ({ id: "checkout_1" })
  } as unknown as CheckoutService;
  const routes = new Routes(checkout, {} as WebhookHandler);
  const response = await routes.postCheckout({
    body: JSON.stringify({ cartId: "cart_1", currency: "USD", lines: [] }),
    headers: {}
  });
  assert.equal(response.status, 201);
});
