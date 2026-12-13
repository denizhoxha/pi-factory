import { find } from '../../features/search/find.ts';
export const euros = (cents: number): string => `${(cents / 100).toFixed(2)} €${find([], '').length}`;
