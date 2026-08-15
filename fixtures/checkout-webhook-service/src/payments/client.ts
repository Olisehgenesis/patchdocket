export interface PaymentRequest {
  checkoutId: string;
  amountCents: number;
  currency: string;
}

export interface PaymentResponse {
  id: string;
  status: "pending";
}

export class PaymentClient {
  constructor(
    private readonly apiUrl: string,
    private readonly apiKey: string
  ) {}

  async createPayment(request: PaymentRequest): Promise<PaymentResponse> {
    const response = await fetch(`${this.apiUrl}/payments`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        "content-type": "application/json"
      },
      body: JSON.stringify(request)
    });
    if (!response.ok) {
      throw new Error(`Payment provider returned ${response.status}`);
    }
    return await response.json() as PaymentResponse;
  }
}
