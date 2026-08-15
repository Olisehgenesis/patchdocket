export interface CartLine {
  sku: string;
  unitPriceCents: number;
  quantity: number;
}

export interface CheckoutRequest {
  cartId: string;
  currency: string;
  lines: CartLine[];
  couponCode?: string;
}

export interface Checkout {
  id: string;
  cartId: string;
  amountCents: number;
  currency: string;
  paymentId: string;
  status: "pending" | "paid" | "failed";
}

export interface PaymentEvent {
  id: string;
  type: "payment.succeeded" | "payment.failed";
  checkoutId: string;
}
