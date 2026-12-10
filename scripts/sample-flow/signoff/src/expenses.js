// Expenses are kept as a list; amounts are cents.
export const add = (list, e) => [...list, e];
export const list = (all, month) => all.filter((e) => e.month === month);
