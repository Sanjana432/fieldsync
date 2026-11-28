import {readFile, stat} from "node:fs/promises";
import {MAX_SNAPSHOT_BYTES, merge, readDocument} from "../fieldsync/static/core.mjs";

async function load(path) {
  const info = await stat(path);
  if (!info.isFile() || info.size > MAX_SNAPSHOT_BYTES) throw new Error(path + " must be a file within 512 KiB.");
  return readDocument(JSON.parse(await readFile(path, "utf8")));
}

try {
  const paths = process.argv.slice(2);
  if (paths.length !== 2) throw new Error("Usage: node scripts/merge.mjs first.json second.json");
  const [left, right] = await Promise.all(paths.map(load));
  process.stdout.write(JSON.stringify(merge(left, right), null, 2) + "\n");
} catch (error) {
  process.stderr.write(error.message + "\n");
  process.exitCode = 1;
}
