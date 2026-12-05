// Run stamp for QA report file names (Prompt 04): local date and time to the second, e.g. 2026-12-01_19-06-12.
// Every run writes its own JSON (qa-home-<stamp>.json, ...), so earlier runs are never overwritten.
// PNG captures keep fixed names on purpose: they always show the current state.
export function runStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}
