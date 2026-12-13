import { itemRow } from '../components/item-row.ts';
import { priceTag } from '../components/price-tag.ts';
export const page = (): string => `${itemRow('pear')} ${priceTag('pear')}`;
