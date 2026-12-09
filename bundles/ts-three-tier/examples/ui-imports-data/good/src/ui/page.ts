import { total } from "../api/total.ts";
export const label = (): string => `total ${total()}`;
