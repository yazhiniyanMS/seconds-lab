/** Writes docs/schemas/*.schema.json from src/schemas/formats.ts. */
import { writeFileSync } from 'node:fs';
import { FORMATS, jsonSchema } from '../src/schemas/formats.ts';
for (const n of Object.keys(FORMATS) as (keyof typeof FORMATS)[]) writeFileSync(`docs/schemas/${n}.schema.json`, JSON.stringify(jsonSchema(n), null, 2) + '\n');
console.log(`wrote ${Object.keys(FORMATS).length} schemas`);
