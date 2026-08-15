export interface ServiceConfig {
  paymentApiUrl: string;
  paymentApiKey: string;
  webhookSecret: string;
  checkoutTaxRate: number;
  maxCheckoutCents: number;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) {
    throw new Error(`Missing configuration: ${name}`);
  }
  return value;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServiceConfig {
  return {
    paymentApiUrl: required(env, "PAYMENT_API_URL"),
    paymentApiKey: required(env, "PAYMENT_API_KEY"),
    webhookSecret: required(env, "WEBHOOK_SECRET"),
    checkoutTaxRate: Number(env.CHECKOUT_TAX_RATE ?? "0.2"),
    maxCheckoutCents: Number(env.MAX_CHECKOUT_CENTS ?? "100000")
  };
}
