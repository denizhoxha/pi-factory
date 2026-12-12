// The ui layer of {{name}}: what a person sees. It asks the api layer and never the data layer.
import { greeting } from "../api/greeting.ts";
export const title = (): string => greeting();
