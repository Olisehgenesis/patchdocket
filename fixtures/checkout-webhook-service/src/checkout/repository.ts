import type { Checkout } from "../domain/types.js";

export class CheckoutRepository {
  private readonly records = new Map<string, Checkout>();

  save(checkout: Checkout): void {
    this.records.set(checkout.id, checkout);
  }

  find(id: string): Checkout | undefined {
    return this.records.get(id);
  }

  updateStatus(id: string, status: Checkout["status"]): void {
    const checkout = this.records.get(id);
    if (!checkout) {
      throw new Error(`Checkout not found: ${id}`);
    }
    this.records.set(id, { ...checkout, status });
  }
}
