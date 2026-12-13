import { priceTag } from './price-tag.ts';
export const itemRow = (id: string): string => `<li>${id} ${priceTag(id)}</li>`;
