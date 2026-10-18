/**
 * Locate and read the per-project bootstrap template — SRS FR-SD-001/FR-SD-002.
 *
 * The template (`db/project-template/001_secure_defaults.sql`) is the single
 * source of secure defaults applied to every project database at provisioning
 * (SRS §10.2 step 3). Keeping the path resolution next to the migration runner
 * means the file is found relative to this module whether the code runs from
 * `src`, compiled output, or a test.
 */

import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** `db/project-template`, resolved from this module (repo-root relative). */
export const PROJECT_TEMPLATE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "db",
  "project-template",
);

/** The canonical secure-defaults bootstrap applied to every project database. */
export const PROJECT_TEMPLATE_FILE = "001_secure_defaults.sql";

/** Read the bootstrap template SQL (fail closed if the file is unreadable). */
export async function readProjectTemplate(dir: string = PROJECT_TEMPLATE_DIR): Promise<string> {
  return readFile(join(dir, PROJECT_TEMPLATE_FILE), "utf8");
}
