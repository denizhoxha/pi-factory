/** Trim a name and collapse its inner spaces. */
export const cleanName = (s) => String(s).trim().replace(/\s+/g, " ");
