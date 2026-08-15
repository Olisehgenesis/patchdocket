import assert from "node:assert/strict";
import test from "node:test";
import type { ServiceConfig } from "../src/config.js";
import { CheckoutRepository } from "../src/checkout/repository.js";
import { CheckoutService } from "../src/checkout/service.js";
import type { PaymentClient } from "../src/payments/client.js";

const config: ServiceConfig = {
  paymentApiUrl: "https://payments.test",
  paymentApiKey: "key",
  webhookSecret: "secret",
  checkoutTaxRate: 0.2,
  maxCheckoutCents: 100000
};

test("creates and persists a checkout", async () => {
  const payments = {
    createPayment: async () => ({ id: "pay_1", status: "pending" as const })
  } as unknown as PaymentClient;
  const repository = new CheckoutRepository();
  const service = new CheckoutService(config, payments, repository);
  const checkout = await service.createCheckout({
    cartId: "cart_1",
    currency: "USD",
    lines: [{ sku: "hat", unitPriceCents: 1000, quantity: 1 }]
  });
  assert.equal(repository.find(checkout.id)?.paymentId, "pay_1");
});

test("rejects checkouts over the configured limit", async () => {
  const payments = { createPayment: async () => assert.fail("must not charge") } as unknown as PaymentClient;
  const service = new CheckoutService(config, payments, new CheckoutRepository());
  await assert.rejects(() => service.createCheckout({
    cartId: "cart_2",
    currency: "USD",
    lines: [{ sku: "bulk", unitPriceCents: 100001, quantity: 1 }]
  }), /exceeds limit/);
});
