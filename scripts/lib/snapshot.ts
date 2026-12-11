import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const sha256 = (content: string | Buffer) => createHash("sha256").update(content).digest("hex");

/** Include quote samples collected after fetch. Never hash a previous manifest into its replacement. */
export function inputHashes(root: string) {
  const files: Record<string, string> = {};
  function visit(dir: string) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    )) {
      const key = dir ? dir + "/" + entry.name : entry.name;
      if (entry.isDirectory()) visit(key);
      else if (entry.isFile() && key !== "dataset.json" && key !== "manifest.json" && key.endsWith(".json")) {
        files[key] = sha256(readFileSync(join(root, key)));
      }
    }
  }
  visit("");
  return files;
}
