export function top(text) {
  const n = new Map();
  for (const w of text.toLowerCase().split(/\s+/).filter(Boolean)) n.set(w, (n.get(w) || 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
}
