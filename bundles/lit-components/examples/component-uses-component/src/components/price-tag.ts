import { PriceController } from '../controllers/price-controller.ts';
export const priceTag = (id: string): string => `${new PriceController().cents(id) / 100} €`;
