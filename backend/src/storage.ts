import { DefaultAzureCredential } from '@azure/identity';
import { BlobServiceClient, type ContainerClient } from '@azure/storage-blob';
import type { Config } from './config.js';

export interface Storage {
  init(): Promise<void>;
  put(name: string, data: Buffer, contentType: string): Promise<void>;
  get(name: string): Promise<Buffer>;
  remove(names: string[]): Promise<void>;
}

/** Scans live in a private container. The app only ever reaches them through the API. */
export class AzureStorage implements Storage {
  private readonly container: ContainerClient;

  constructor(config: Pick<Config, 'AZURE_STORAGE_CONNECTION_STRING' | 'AZURE_STORAGE_ACCOUNT_URL' | 'AZURE_STORAGE_CONTAINER'>) {
    const service = config.AZURE_STORAGE_CONNECTION_STRING
      ? BlobServiceClient.fromConnectionString(config.AZURE_STORAGE_CONNECTION_STRING)
      : new BlobServiceClient(config.AZURE_STORAGE_ACCOUNT_URL!, new DefaultAzureCredential());
    this.container = service.getContainerClient(config.AZURE_STORAGE_CONTAINER);
  }

  async init(): Promise<void> {
    await this.container.createIfNotExists();
  }

  async put(name: string, data: Buffer, contentType: string): Promise<void> {
    await this.container.getBlockBlobClient(name).uploadData(data, { blobHTTPHeaders: { blobContentType: contentType } });
  }

  async get(name: string): Promise<Buffer> {
    return this.container.getBlockBlobClient(name).downloadToBuffer();
  }

  async remove(names: string[]): Promise<void> {
    await Promise.all(names.map((name) => this.container.getBlockBlobClient(name).deleteIfExists({ deleteSnapshots: 'include' })));
  }
}
