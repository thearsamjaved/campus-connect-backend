import fs from 'node:fs/promises';
import path from 'node:path';

/** Development stand-in for Cosmos DB: one JSON document per line in an append-only file. */
export async function createLocalStore({ file }) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.appendFile(file, '');
  return {
    append: (doc) => fs.appendFile(file, `${JSON.stringify(doc)}\n`),
    async list(email, limit) {
      const lines = (await fs.readFile(file, 'utf8')).split('\n').filter(Boolean);
      return lines.map((line) => JSON.parse(line)).filter((doc) => doc.email === email).reverse().slice(0, limit);
    },
  };
}
