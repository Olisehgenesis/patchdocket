import assert from "node:assert/strict";
import test from "node:test";
import { CheckoutRepository } from "../src/checkout/repository.js";
import { WebhookHandler } from "../src/webhooks/handler.js";
import { signPayload } from "../src/webhooks/signature.js";

test("marks a checkout paid", () => {
  const repository = new CheckoutRepository();
  repository.save({
    id: "checkout_1",
    cartId: "cart_1",
    amountCents: 1200,
    currency: "USD",
    paymentId: "pay_1",
    status: "pending"
  });
  const handler = new WebhookHandler({
    paymentApiUrl: "url",
    paymentApiKey: "key",
    webhookSecret: "secret",
    checkoutTaxRate: 0.2,
    maxCheckoutCents: 100000
  }, repository);
  const payload = JSON.stringify({
    id: "evt_1",
    type: "payment.succeeded",
    checkoutId: "checkout_1"
  });
  handler.handle(payload, signPayload(payload, "secret"));
  assert.equal(repository.find("checkout_1")?.status, "paid");
});
