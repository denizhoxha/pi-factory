import { price } from '../services/prices.ts';
export class PriceController {
  cents(id: string): number {
    return price(id);
  }
}
