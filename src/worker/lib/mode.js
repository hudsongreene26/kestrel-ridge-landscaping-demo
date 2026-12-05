// Site mode comes from site.config.js (Prompt 06): "live" only when it says so. Anything else is demo.
import { siteConfig } from "../../../site.config.js";

export const siteMode = () => (siteConfig.mode === "live" ? "live" : "demo");
