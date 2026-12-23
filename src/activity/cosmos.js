import { CosmosClient } from '@azure/cosmos';

/** Works against Azure Cosmos DB (NoSQL API) and the local Cosmos emulator. */
export async function createCosmosStore({ endpoint, key, database, container }) {
  const client = new CosmosClient({ endpoint, key });
  const { database: db } = await client.databases.createIfNotExists({ id: database });
  const { container: items } = await db.containers.createIfNotExists({ id: container, partitionKey: { paths: ['/email'] } });
  return {
    append: (doc) => items.items.create(doc),
    async list(email, limit) {
      const { resources } = await items.items.query({
        query: 'SELECT c.id, c.email, c.type, c.details, c.timestamp FROM c WHERE c.email = @email ORDER BY c.timestamp DESC OFFSET 0 LIMIT @limit',
        parameters: [{ name: '@email', value: email }, { name: '@limit', value: limit }],
      }, { partitionKey: email }).fetchAll();
      return resources;
    },
  };
}
