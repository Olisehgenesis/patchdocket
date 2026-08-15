import type { CartLine } from "../domain/types.js";

const COUPON_PERCENTAGES: Record<string, number> = {
  SAVE10: 10,
  VIP20: 20
};

export function subtotalCents(lines: CartLine[]): number {
  return lines.reduce((sum, line) => sum + line.unitPriceCents * line.quantity, 0);
}

export function discountCents(subtotal: number, couponCode?: string): number {
  const percentage = couponCode ? COUPON_PERCENTAGES[couponCode] ?? 0 : 0;
  return Math.floor(subtotal * percentage / 100);
}

export function calculateTotalCents(
  lines: CartLine[],
  taxRate: number,
  couponCode?: string
): number {
  const discounted = subtotalCents(lines) - discountCents(subtotalCents(lines), couponCode);
  return discounted + Math.round(discounted * taxRate);
}
