import type { ServiceConfig } from "../config.js";
import { CheckoutRepository } from "../checkout/repository.js";
import type { PaymentEvent } from "../domain/types.js";
import { verifySignature } from "./signature.js";

export class WebhookHandler {
  constructor(
    private readonly config: ServiceConfig,
    private readonly repository: CheckoutRepository
  ) {}

  handle(rawBody: string, signature: string): void {
    if (!verifySignature(rawBody, signature, this.config.webhookSecret)) {
      throw new Error("Invalid webhook signature");
    }
    const event = JSON.parse(rawBody) as PaymentEvent;
    this.dispatch(event);
  }

  private dispatch(event: PaymentEvent): void {
    if (event.type === "payment.succeeded") {
      this.repository.updateStatus(event.checkoutId, "paid");
      return;
    }
    if (event.type === "payment.failed") {
      this.repository.updateStatus(event.checkoutId, "failed");
    }
  }
}
