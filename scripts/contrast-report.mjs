// Prints the WCAG contrast ratio for every color pair the Figma components and frames use (src/lib/contrast.js).
// Flags text pairs under 4.5:1. Usage: npm run qa:contrast
import { evaluatePairs } from "../src/lib/contrast.js";

const rows = evaluatePairs();
for (const r of rows) {
  const flag = r.bodyFlag ? "  <-- under 4.5:1 for body text" : "";
  console.log(`${r.ratio.toFixed(2).padStart(6)}:1  ${r.verdict.padEnd(16)} ${`${r.fg} on ${r.bg}`.padEnd(58)} ${r.use}${flag}`);
}
