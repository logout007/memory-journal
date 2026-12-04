// Regenerate test/vectors.json. Only do this on a deliberate format change.
import { writeFileSync } from 'node:fs';
import { buildVectors } from './vectors-lib.ts';

const v = await buildVectors();
writeFileSync(new URL('./vectors.json', import.meta.url), JSON.stringify(v, null, 2) + '\n');
console.log('wrote test/vectors.json');
