// A discount on a whole bill, shared out over its lines in proportion to what each line costs,
// so every line carries its part (and the parts add up to the discount exactly, to the paisa).
// The patient sees one discount on the bill; reports and referral fees (which work from each
// line's total) see what was really charged.

export type DiscountMode = 'none' | 'percent' | 'amount';

const round2 = (n: number) => Math.round(n * 100) / 100;

// The discount in rupees for a subtotal: a percentage of it, or a fixed amount, never more
// than the subtotal and never below 0.
export function discountFor(subtotal: number, mode: DiscountMode, value: number): number {
  if (mode === 'none' || !Number.isFinite(value) || value <= 0 || subtotal <= 0) return 0;
  const raw = mode === 'percent' ? (subtotal * Math.min(value, 100)) / 100 : value;
  return round2(Math.min(Math.max(raw, 0), subtotal));
}

// How much of the discount each line carries: proportional to its amount (quantity × price),
// rounded to the paisa with the leftover paise going to the lines that lose the most to
// rounding, so the parts always add up to the discount. Lines that cost nothing carry none.
export function allocateDiscount(lineAmounts: number[], discount: number): number[] {
  const paise = lineAmounts.map(a => Math.max(0, Math.round((Number(a) || 0) * 100)));
  const gross = paise.reduce((sum, p) => sum + p, 0);
  if (gross === 0 || !(discount > 0)) return lineAmounts.map(() => 0);
  const total = Math.min(Math.round(discount * 100), gross);
  const exact = paise.map(p => (total * p) / gross);
  const shares = exact.map(Math.floor);
  const byLoss = (down: boolean) => paise.map((p, i) => i).filter(i => paise[i] > 0)
    .sort((a, b) => {
      const fa = exact[a] - shares[a], fb = exact[b] - shares[b];
      return fa === fb ? a - b : down ? fa - fb : fb - fa;
    });
  let diff = total - shares.reduce((sum, v) => sum + v, 0);
  for (const i of byLoss(false)) { if (diff <= 0) break; shares[i]++; diff--; }
  for (const i of byLoss(true)) { if (diff >= 0) break; if (shares[i] > 0) { shares[i]--; diff++; } }
  return shares.map(v => v / 100);
}

// The items with their share of the discount and their total after it.
export function applyDiscount<T extends { quantity: number; unitPrice: number }>(items: T[], discount: number):
  Array<T & { discountAmount: number; total: number }> {
  const amounts = items.map(item => round2(item.quantity * item.unitPrice));
  const shares = allocateDiscount(amounts, discount);
  return items.map((item, i) => ({ ...item, discountAmount: shares[i], total: round2(amounts[i] - shares[i]) }));
}

// Whether a discount needs the Super Admin's approval: more than the amount limit, or more
// than the percentage limit of the bill (the subtotal, before the discount). The database
// applies the same rule (apply_discount_rules()).
export function needsApproval(discount: number, subtotal: number, limits: { amount: number; percent: number }): boolean {
  return discount > 0 && (discount > limits.amount || (subtotal > 0 && (discount * 100) / subtotal > limits.percent));
}
