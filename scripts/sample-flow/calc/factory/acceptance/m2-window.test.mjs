// @slow [R3] the window
const { show } = await import("../../js/main.mjs").catch(() => ({ show: () => "" }));
if (show(1) !== "1") { console.log("FAIL show"); process.exit(1); }
console.log("PASS show");
