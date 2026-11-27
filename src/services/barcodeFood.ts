import type { FoodResult } from './foodNutrition';

export type BarcodeFood = FoodResult | (Omit<FoodResult, 'unit' | 'caloriesPer100'> & {
  unit: 'serving';
  caloriesPerServing: number;
});

export interface ScannedBarcode {
  code: string;
  isUpce: boolean;
}

const BARCODE = /^(?:\d{8}|\d{12,14})$/;
const APP_ID = 'CalorieTrack/1.0 (https://github.com/josiasmanzur02/food-tracker)';
const PRODUCT_FIELDS = [
  'code', 'product_name', 'product_name_en', 'brands', 'nutriments',
  'nutrition_data_per', 'serving_size', 'serving_quantity',
  'serving_quantity_unit', 'product_quantity_unit'
];

class BarcodeLookupError extends Error {}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function label(value: unknown): string | null {
  return typeof value === 'string' ? value.trim() || null : null;
}

function nonnegative(value: unknown): number | null {
  const number = typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())
    ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) && number >= 0 ? number : null;
}

function metricUnit(value: unknown): 'g' | 'ml' | null {
  const unit = label(value)?.toLowerCase();
  return unit === 'g' || unit === 'ml' ? unit : null;
}

function energy(nutrients: Record<string, unknown>, basis: '100g' | 'serving'): number | null {
  const kcal = nonnegative(nutrients[`energy-kcal_${basis}`]);
  if (kcal !== null) return kcal;
  const kj = nonnegative(nutrients[`energy-kj_${basis}`]) ?? nonnegative(nutrients[`energy_${basis}`]);
  return kj === null ? null : kj / 4.184;
}

export function normalizeBarcodeFood(payload: unknown, code: string): BarcodeFood | null {
  const product = record(record(payload).product);
  const description = label(product.product_name_en) ?? label(product.product_name);
  if (!description) return null;

  const nutrients = record(product.nutriments);
  const perServing = energy(nutrients, 'serving');
  const per100 = energy(nutrients, '100g');
  const servingUnit = metricUnit(product.serving_quantity_unit);
  const packageUnit = metricUnit(product.product_quantity_unit);
  const hasServingBasis = product.nutrition_data_per === 'serving';
  const unit = (hasServingBasis ? servingUnit ?? packageUnit : packageUnit ?? servingUnit) ?? 'g';
  const quantity = nonnegative(product.serving_quantity);
  const servingAmount = servingUnit === unit && quantity !== null && quantity >= 0.1 && quantity <= 10000
    ? quantity : null;
  const servingSize = label(product.serving_size);
  const productCode = label(product.code);
  const details = {
    id: productCode && BARCODE.test(productCode) ? productCode : code,
    description,
    brand: label(product.brands)
  };

  if (servingAmount || !hasServingBasis) {
    const fromServing = servingAmount && perServing !== null ? perServing * 100 / servingAmount : null;
    const caloriesPer100 = hasServingBasis ? fromServing ?? per100 : per100 ?? fromServing;
    if (caloriesPer100 !== null && Number.isFinite(caloriesPer100)) {
      return {
        ...details, unit, caloriesPer100, servingAmount,
        servingDescription: servingAmount ? `${servingAmount} ${unit}` : null
      };
    }
  }

  if (perServing !== null && hasServingBasis) {
    return {
      ...details, unit: 'serving', caloriesPerServing: perServing,
      servingAmount: 1, servingDescription: servingSize
    };
  }
  return null;
}

// UPC-E compresses the zeroes in a UPC-A. EAN-8 uses a different encoding.
function expandUpce(code: string): string | null {
  if (!/^[01]\d{7}$/.test(code)) return null;
  const [system, a, b, c, d, e, last, check] = code;
  switch (last) {
    case '0': case '1': case '2': return `${system}${a}${b}${last}0000${c}${d}${e}${check}`;
    case '3': return `${system}${a}${b}${c}00000${d}${e}${check}`;
    case '4': return `${system}${a}${b}${c}${d}00000${e}${check}`;
    default: return `${system}${a}${b}${c}${d}${e}0000${last}${check}`;
  }
}

export async function lookupBarcode(
  input: string,
  signal: AbortSignal,
  isUpce?: boolean
): Promise<BarcodeFood> {
  const code = input.replace(/[\s-]/g, '');
  if (!BARCODE.test(code)) throw new BarcodeLookupError('Enter the 8, 12, 13 or 14 digits printed below the barcode.');
  if (!navigator.onLine) throw new BarcodeLookupError('Barcode lookup needs internet. You can still add calories manually.');

  const expanded = isUpce === false ? null : expandUpce(code);
  const candidates = expanded ? (isUpce ? [expanded, code] : [code, expanded]) : [code];
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  signal.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 12000);

  try {
    for (const candidate of candidates) {
      const url = new URL(`https://world.openfoodfacts.org/api/v3/product/${candidate}`);
      url.searchParams.set('fields', PRODUCT_FIELDS.join(','));
      const response = await fetch(url, {
        headers: { 'X-User-Agent': APP_ID },
        signal: controller.signal
      });
      if (response.status === 404) continue;
      if (response.status === 429) throw new BarcodeLookupError('Too many barcode lookups. Try again in a minute.');
      if (!response.ok) throw new BarcodeLookupError('The barcode database is unavailable right now. Try again in a moment.');

      const food = normalizeBarcodeFood(await response.json(), candidate);
      if (food) return food;
      throw new BarcodeLookupError('This product has incomplete calorie data. You can log the calories from the label manually.');
    }
    throw new BarcodeLookupError('No product found for this barcode. Check the digits or add calories manually.');
  } catch (error) {
    if (signal.aborted || error instanceof BarcodeLookupError) throw error;
    if (controller.signal.aborted) throw new BarcodeLookupError('Barcode lookup took too long. Try again.');
    throw new BarcodeLookupError('Couldn’t reach the barcode database. Check your connection and try again.');
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}
