// [R1] [R2] [R3]
let bad = 0; const ok = (name, c) => { console.log((c ? "PASS " : "FAIL ") + name); if (!c) bad++; };
try {
  const { add, sub, clamp } = await import("../../src/calc.mjs");
  ok("R1 add", add(1, 2) === 3); ok("R2 sub", sub(3, 1) === 2); ok("R3 clamp keeps", clamp(5) === 5);
} catch (e) { ok("the product loads: " + e.message, false); }
process.exit(bad ? 1 : 0);
