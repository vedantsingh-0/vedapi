import "dotenv/config";
import { productionConfig } from "./production.js";

// Refuse to boot with staging settings, missing secrets or an ambiguous mode.
productionConfig(process.env);
await import("./index.js");
