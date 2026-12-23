import { BlobServiceClient } from '@azure/storage-blob';
import { QueueServiceClient } from '@azure/storage-queue';
import { DefaultAzureCredential } from '@azure/identity';

/** Azure Storage, or the Azurite emulator locally. Returns null when uploads are not configured. */
export function createStorage({ connection, account }) {
  if (!connection && !account) return null;
  const credential = connection ? null : new DefaultAzureCredential();
  const blobs = connection
    ? BlobServiceClient.fromConnectionString(connection)
    : new BlobServiceClient(`https://${account}.blob.core.windows.net`, credential);
  const queues = connection
    ? QueueServiceClient.fromConnectionString(connection)
    : new QueueServiceClient(`https://${account}.queue.core.windows.net`, credential);

  const temp = blobs.getContainerClient('uploads-temp');
  const final = blobs.getContainerClient('uploads');
  const queue = queues.getQueueClient('image-uploads');

  let ready;
  const ensure = () => {
    ready ??= Promise.all([temp.createIfNotExists(), final.createIfNotExists(), queue.createIfNotExists()])
      .catch((err) => { ready = undefined; throw err; });
    return ready;
  };

  return {
    async putTemp(name, buffer, contentType) {
      await ensure();
      await temp.getBlockBlobClient(name).uploadData(buffer, { blobHTTPHeaders: { blobContentType: contentType } });
    },
    // Azure Functions expects queue messages to be base64
    enqueue: (message) => queue.sendMessage(Buffer.from(JSON.stringify(message)).toString('base64')),
    readPhoto: (url) => final.getBlockBlobClient(url.slice(final.url.length + 1)).downloadToBuffer(),
  };
}
