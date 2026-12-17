import { ListMultipartUploadsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { config } from "../../src/config";

let client: S3Client | undefined;
const s3 = () =>
  (client ??= new S3Client({
    endpoint: config.s3.endpoint,
    region: config.s3.region,
    forcePathStyle: true,
    credentials: { accessKeyId: config.s3.accessKey, secretAccessKey: config.s3.secretKey },
  }));

// Keys in the test bucket under a prefix (first 1,000 is plenty for tests).
export async function listKeys(prefix: string): Promise<string[]> {
  const res = await s3().send(new ListObjectsV2Command({ Bucket: config.s3.bucket, Prefix: prefix }));
  return (res.Contents ?? []).map((o) => o.Key!);
}

// Multipart uploads started but neither completed nor aborted. MinIO matches the exact key only, not a prefix.
export async function listOpenUploads(key: string): Promise<string[]> {
  const res = await s3().send(new ListMultipartUploadsCommand({ Bucket: config.s3.bucket, Prefix: key }));
  return (res.Uploads ?? []).map((u) => u.Key!);
}
