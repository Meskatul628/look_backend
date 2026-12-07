export interface StoredFile {
  url: string;
  key: string;
  mimeType: string;
  size: number;
  thumbnail?: string;
}

export interface IStorageProvider {
  saveFile(params: {
    buffer: Buffer;
    originalName: string;
    mimeType: string;
    folder: string;
  }): Promise<StoredFile>;
  deleteFile(key: string): Promise<void>;
}
