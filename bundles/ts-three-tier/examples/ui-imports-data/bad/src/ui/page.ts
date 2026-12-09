import { rows } from "../data/db.ts";
export const label = (): string => `${rows().length} rows`;
