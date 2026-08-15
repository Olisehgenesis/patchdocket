import assert from "node:assert/strict";
import test from "node:test";
import { calculateTotalCents, discountCents, subtotalCents } from "../src/checkout/pricing.js";

test("calculates subtotal", () => {
  assert.equal(subtotalCents([{ sku: "hat", unitPriceCents: 2500, quantity: 2 }]), 5000);
});

test("applies coupons and tax", () => {
  assert.equal(discountCents(5000, "SAVE10"), 500);
  assert.equal(calculateTotalCents(
    [{ sku: "hat", unitPriceCents: 5000, quantity: 1 }],
    0.2,
    "SAVE10"
  ), 5400);
});
