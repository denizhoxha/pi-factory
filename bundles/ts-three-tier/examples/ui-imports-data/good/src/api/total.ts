import { rows } from "../data/db.ts";
export const total = (): number => rows().reduce((a, b) => a + b, 0);
