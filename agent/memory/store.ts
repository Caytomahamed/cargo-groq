import { readFileSync, writeFileSync } from "node:fs";
import { join } from 'node:path';
const path = (f: string) => join(process.env.DATA_DIR || join(process.cwd(), 'data'), f);
export const load = (f: string) => JSON.parse(readFileSync(path(f), "utf8"));
export const save = (f: string, d: unknown) => writeFileSync(path(f), JSON.stringify(d, null, 2));
export const text = (f: string) => readFileSync(path(f), "utf8");
