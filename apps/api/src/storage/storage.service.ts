import type { Readable } from "node:stream";
import { DeleteObjectCommand, GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { Global, Injectable, Module } from "@nestjs/common";
import { config } from "../config";

@Injectable()
export class StorageService {
  private readonly s3 = new S3Client({
    endpoint: config.s3.endpoint,
    region: config.s3.region,
    forcePathStyle: true,
    credentials: { accessKeyId: config.s3.accessKey, secretAccessKey: config.s3.secretKey },
    // Every call is bounded; the request timeout is per socket inactivity, so long streams still work.
    requestHandler: { connectionTimeout: 5_000, requestTimeout: 60_000 },
  });
  private readonly bucket = config.s3.bucket;

  /** Streams `body` to S3. queueSize 1 keeps at most ~2 parts (5 MB each) in memory, whatever the file size. */
  async upload(key: string, body: Readable): Promise<void> {
    await new Upload({ client: this.s3, params: { Bucket: this.bucket, Key: key, Body: body }, queueSize: 1 }).done();
  }

  async getStream(key: string): Promise<Readable> {
    const res = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return res.Body as Readable;
  }

  async delete(key: string): Promise<void> {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

// Global like PrismaModule: one S3 client (one socket pool) for every feature module.
@Global()
@Module({ providers: [StorageService], exports: [StorageService] })
export class StorageModule {}
