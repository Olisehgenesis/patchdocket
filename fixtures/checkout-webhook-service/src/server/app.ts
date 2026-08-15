import { CheckoutRepository } from "../checkout/repository.js";
import { CheckoutService } from "../checkout/service.js";
import { loadConfig } from "../config.js";
import { PaymentClient } from "../payments/client.js";
import { WebhookHandler } from "../webhooks/handler.js";
import { Routes } from "./routes.js";

export function createApp(env: NodeJS.ProcessEnv = process.env): Routes {
  const config = loadConfig(env);
  const repository = new CheckoutRepository();
  const payments = new PaymentClient(config.paymentApiUrl, config.paymentApiKey);
  return new Routes(
    new CheckoutService(config, payments, repository),
    new WebhookHandler(config, repository)
  );
}
