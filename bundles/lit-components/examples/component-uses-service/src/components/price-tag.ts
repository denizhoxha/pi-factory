import { price } from '../services/prices.ts';
export const priceTag = (id: string): string => `${price(id) / 100} €`;
