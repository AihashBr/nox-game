// Writes schemas/<format>.schema.json for every format. Run with `npm run schemas`.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { formats, jsonSchema, type FormatName } from '../src/index';

const outputDir = fileURLToPath(new URL('../schemas/', import.meta.url));
mkdirSync(outputDir, { recursive: true });

for (const name of Object.keys(formats) as FormatName[]) {
  const file = `${outputDir}${name}.schema.json`;
  writeFileSync(file, `${JSON.stringify(jsonSchema(name), null, 2)}\n`);
  console.log(`wrote schemas/${name}.schema.json`);
}
