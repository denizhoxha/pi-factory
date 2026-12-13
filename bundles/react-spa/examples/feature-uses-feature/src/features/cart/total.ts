import { find } from '../search/find.ts';
import { euros } from '../../shared/lib/money.ts';
export const total = (cents: number[]): string => euros(cents.reduce((a, b) => a + b, find([], '').length));
