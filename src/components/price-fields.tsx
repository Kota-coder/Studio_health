"use client";

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useT } from '@/components/language-provider';
import { formatINR } from '@/lib/format';
import { discountFrom, marginPercent, priceOrNull, sellingFrom } from '@/lib/pricing';

// The four price fields as typed: cost, list, discount % and selling. Entering the discount
// works out the selling price, and entering the selling price works out the discount.
export interface PriceState { cost: string; list: string; discount: string; selling: string }

export const emptyPrices: PriceState = { cost: '', list: '', discount: '', selling: '' };

export function pricesFrom(values: { cost?: number | null; list?: number | null; selling?: number | null }): PriceState {
  const text = (n?: number | null) => (n == null ? '' : String(n));
  const list = text(values.list), selling = text(values.selling);
  return { cost: text(values.cost), list, selling, discount: discountFrom(list, selling) };
}

// The prices to save, or an error message. The selling price may not be above the list price.
export function readPrices(state: PriceState, opts: { listRequired: boolean; listName?: string }):
  { cost: number | null; list: number | null; selling: number | null } | string {
  const cost = priceOrNull(state.cost), list = priceOrNull(state.list), selling = priceOrNull(state.selling);
  const L = opts.listName ?? 'list price';
  if (opts.listRequired && list == null) return `Enter the ${L}.`;
  if ([cost, list, selling].some(n => n != null && (!Number.isFinite(n) || n < 0))) return 'Prices must be 0 or more.';
  if (list != null && selling != null && selling > list) return `The selling price cannot be above the ${L}.`;
  if (list == null && selling != null) return `Enter the ${L} too, or clear the selling price.`;
  return { cost, list, selling: selling != null && selling !== list ? selling : null };
}

// Cost (what we pay the vendor), list price (what we quote), discount and selling price (what
// we charge). costLabel/costHelp say whether a cost applies; `unit` names what the prices are for.
export function PriceFields({ value, onChange, idPrefix, costLabel, costHelp, showCost = true, listRequired = true, unit, listLabel, listHelp }: {
  value: PriceState;
  onChange: (value: PriceState) => void;
  idPrefix: string;
  costLabel?: string;
  costHelp?: string;
  showCost?: boolean;
  listRequired?: boolean;
  unit?: string; // e.g. "the package"
  listLabel?: string; // e.g. "MRP (₹)" for medicines; default "List price (₹)"
  listHelp?: string;
}) {
  const t = useT();
  const set = (patch: Partial<PriceState>) => onChange({ ...value, ...patch });
  const cost = priceOrNull(value.cost);
  const effective = priceOrNull(value.selling) ?? priceOrNull(value.list);
  const margin = marginPercent(cost, effective);
  const suffix = unit ? ` ${unit}` : '';

  return (
    <div className="space-y-3 rounded-md border bg-muted/30 p-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {showCost && (
          <div>
            <Label htmlFor={`${idPrefix}-cost`}>{costLabel ?? t('Cost price (₹)')}{suffix}</Label>
            <Input id={`${idPrefix}-cost`} type="number" inputMode="decimal" min="0" step="0.01" value={value.cost}
              onChange={e => set({ cost: e.target.value })} placeholder="e.g., 100.00" />
            <p className="mt-1 text-xs text-muted-foreground">{costHelp ?? t('What we pay the vendor.')}</p>
          </div>
        )}
        <div>
          <Label htmlFor={`${idPrefix}-list`}>{t(listLabel ?? 'List price (₹)')}{suffix}{listRequired ? ' *' : ''}</Label>
          <Input id={`${idPrefix}-list`} type="number" inputMode="decimal" min="0" step="0.01" value={value.list}
            onChange={e => {
              const list = e.target.value;
              onChange({ ...value, list, selling: value.discount ? sellingFrom(list, value.discount) : value.selling, discount: value.discount });
            }} placeholder="e.g., 150.00" />
          <p className="mt-1 text-xs text-muted-foreground">{t(listHelp ?? 'What we quote the customer.')}</p>
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-discount`}>{t('Discount (%)')}</Label>
          <Input id={`${idPrefix}-discount`} type="number" inputMode="decimal" min="0" max="100" step="0.01" value={value.discount}
            onChange={e => { const discount = e.target.value; onChange({ ...value, discount, selling: sellingFrom(value.list, discount) }); }} placeholder="e.g., 10" />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-selling`}>{t('Selling price (₹)')}{suffix}</Label>
          <Input id={`${idPrefix}-selling`} type="number" inputMode="decimal" min="0" step="0.01" value={value.selling}
            onChange={e => { const selling = e.target.value; onChange({ ...value, selling, discount: discountFrom(value.list, selling) }); }} placeholder={value.list || 'e.g., 135.00'} />
          <p className="mt-1 text-xs text-muted-foreground">{t(listLabel?.startsWith('MRP') ? 'What we charge after the discount. Empty: the MRP.' : 'What we charge after the discount. Empty: the list price.')}</p>
        </div>
      </div>
      {effective != null && (
        <p className="text-sm">
          {t('Charged')}: <span className="font-semibold">{formatINR(effective)}</span>
          {margin != null && <span className="text-muted-foreground"> · {t('margin {n}%', { n: margin })}</span>}
        </p>
      )}
    </div>
  );
}
