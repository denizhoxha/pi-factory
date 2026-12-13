import { euros } from '../../shared/lib/money.ts';
export const total = (cents: number[]): string => euros(cents.reduce((a, b) => a + b, 0));
