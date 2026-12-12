// The api layer of {{name}}: what the product can do, built on the data layer.
import { allNames } from "../data/store.ts";
export const greeting = (): string => `Hello from ${allNames().join(", ")}`;
