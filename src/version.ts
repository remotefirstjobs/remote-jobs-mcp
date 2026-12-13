import { readFileSync } from "node:fs";

interface PackageJson {
  version: string;
}

// package.json sits one level above both src/ and dist/.
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as PackageJson;

export const VERSION = pkg.version;
export const USER_AGENT = `rfj-mcp/${VERSION} (+https://remotefirstjobs.com/mcp)`;
