import { total } from '../../features/cart/total.ts';
import { find } from '../../features/search/find.ts';
export const shop = (names: string[], cents: number[]): string => `${find(names, 'a').length} items, ${total(cents)}`;
