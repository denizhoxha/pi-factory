// The total of a month, in cents.
export const total = (list) => list.reduce((a, e) => a + e.cents, 0);
