import { randomUUID } from "node:crypto";
import type { ServiceConfig } from "../config.js";
import type { Checkout, CheckoutRequest } from "../domain/types.js";
import { PaymentClient } from "../payments/client.js";
import { calculateTotalCents } from "./pricing.js";
import { CheckoutRepository } from "./repository.js";

export class CheckoutService {
  constructor(
    private readonly config: ServiceConfig,
    private readonly payments: PaymentClient,
    private readonly repository: CheckoutRepository
  ) {}

  async createCheckout(request: CheckoutRequest): Promise<Checkout> {
    const id = randomUUID();
    const amountCents = calculateTotalCents(
      request.lines,
      this.config.checkoutTaxRate,
      request.couponCode
    );
    if (amountCents > this.config.maxCheckoutCents) {
      throw new Error("Checkout amount exceeds limit");
    }
    const payment = await this.payments.createPayment({
      checkoutId: id,
      amountCents,
      currency: request.currency
    });
    const checkout: Checkout = {
      id,
      cartId: request.cartId,
      amountCents,
      currency: request.currency,
      paymentId: payment.id,
      status: "pending"
    };
    this.repository.save(checkout);
    return checkout;
  }
}
