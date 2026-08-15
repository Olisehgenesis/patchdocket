import type { CheckoutRequest } from "../domain/types.js";
import { CheckoutService } from "../checkout/service.js";
import { WebhookHandler } from "../webhooks/handler.js";

export interface HttpRequest {
  body: string;
  headers: Record<string, string | undefined>;
}

export interface HttpResponse {
  status: number;
  body: unknown;
}

export class Routes {
  constructor(
    private readonly checkout: CheckoutService,
    private readonly webhooks: WebhookHandler
  ) {}

  async postCheckout(request: HttpRequest): Promise<HttpResponse> {
    const checkout = await this.checkout.createCheckout(
      JSON.parse(request.body) as CheckoutRequest
    );
    return { status: 201, body: checkout };
  }

  postPaymentWebhook(request: HttpRequest): HttpResponse {
    this.webhooks.handle(request.body, request.headers["x-payment-signature"] ?? "");
    return { status: 204, body: null };
  }
}
