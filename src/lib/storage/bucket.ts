import { createHash } from "node:crypto";
import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CopyObjectCommand, CreateMultipartUploadCommand,
  DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand,
  UploadPartCommand, type CompletedPart, type S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { timeUpload, uploadCount, uploadMetric } from "@/lib/upload-timing";
import { cached, forget, remember, restore } from "./cache";
import { mapLimit, StorageError, type Objects, type ReadOptions, type WriteOptions } from "./rules/objects";

type Reply = { $metadata?: { httpStatusCode?: number; attempts?: number; totalRetryDelay?: number } };
function metrics(reply: Reply) {
  uploadCount("cos_attempts", reply?.$metadata?.attempts ?? 1);
  uploadMetric("cos_retry_delay", reply?.$metadata?.totalRetryDelay ?? 0);
}

export class Bucket implements Objects {
  constructor(readonly client: S3Client, private name: string, private budget: number) {}

  restore(site: string, digest: string, unpack: () => Promise<Uint8Array>) {
    return restore(this.name + "/restored/" + site + "/" + digest, this.budget, unpack);
  }

  private address(Key: string) { return { Bucket: this.name, Key }; }

  missing(error: unknown) {
    const e = error as Reply & Error;
    return e?.$metadata?.httpStatusCode === 404 || e?.name === "NoSuchKey" || e?.name === "NotFound";
  }

  async inspect(key: string, directory = false) {
    try {
      const head = await this.client.send(new HeadObjectCommand(this.address(key)));
      return { kind: "file", size: head.ContentLength ?? null } as const;
    } catch (error) {
      if (!this.missing(error)) throw error;
    }
    if (directory) {
      const page = await this.client.send(new ListObjectsV2Command({ Bucket: this.name, Prefix: key + "/", MaxKeys: 1 }));
      if (page.KeyCount ?? page.Contents?.length) return { kind: "directory", size: null } as const;
    }
    return { kind: "missing", size: null } as const;
  }

  async *scan(Prefix: string) {
    const seen = new Set<string>();
    let cursor: string | undefined;
    for (;;) {
      const page = await this.client.send(new ListObjectsV2Command({ Bucket: this.name, Prefix, ContinuationToken: cursor }));
      for (const { Key, LastModified, Size } of page.Contents ?? []) {
        if (Key?.startsWith(Prefix)) yield { key: Key, modifiedAt: LastModified?.valueOf() ?? 0, byteSize: Size ?? 0 };
      }
      if (!page.IsTruncated) return;
      cursor = page.NextContinuationToken;
      if (!cursor || seen.has(cursor)) throw new StorageError("invalid object listing continuation");
      seen.add(cursor);
    }
  }

  async get(key: string, { range, cache }: ReadOptions) {
    const id = this.name + "/" + key;
    const hit = cache && cached(id);
    if (hit) return { bytes: hit, total: hit.length };
    const Range = range && "bytes=" + range.join("-");
    try {
      const result = await this.client.send(new GetObjectCommand({ ...this.address(key), Range }));
      if (!result.Body) throw new StorageError("empty object body");
      const bytes = await result.Body.transformToByteArray();
      if (cache) remember(id, bytes, this.budget);
      return { bytes, total: Number(result.ContentRange?.split("/")[1] ?? bytes.length) };
    } catch (error) {
      const e = error as Reply & Error;
      if (range?.[0] === 0 && (e?.name === "InvalidRange" || e?.$metadata?.httpStatusCode === 416)) {
        return { total: 0, bytes: new Uint8Array() };
      }
      throw error;
    }
  }

  async hash(key: string) {
    const { Body } = await this.client.send(new GetObjectCommand(this.address(key)));
    if (!Body) throw new StorageError("Empty object body");
    const hash = createHash("sha256"), reader = Body.transformToWebStream().getReader();
    let size = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return { size, digest: hash.digest("hex") };
      hash.update(chunk.value);
      size += chunk.value.length;
    }
  }

  async put(key: string, body: Uint8Array | ReadableStream<Uint8Array>, options: WriteOptions = {}) {
    if (!(body instanceof Uint8Array)) {
      await this.multipart(key, body);
      forget(this.name + "/" + key);
      return;
    }
    const command = new PutObjectCommand({
      ...this.address(key), Body: body, ContentType: options.mime,
      IfNoneMatch: options.immutable ? "*" : undefined, CacheControl: options.private ? "private, no-store" : undefined,
    });
    await timeUpload("cos", () => this.client.send(command).then(metrics, error => { metrics(error); throw error; }));
    if (options.cache) remember(this.name + "/" + key, body, this.budget);
  }

  private async multipart(key: string, stream: ReadableStream<Uint8Array>) {
    const target = this.address(key);
    const { UploadId } = await this.client.send(new CreateMultipartUploadCommand(target));
    const upload = { ...target, UploadId };
    const abort = () => this.client.send(new AbortMultipartUploadCommand(upload));
    const Parts: CompletedPart[] = [];
    try {
      const reader = stream.getReader();
      let done = false;
      while (!done) {
        const chunks = [];
        let length = 0;
        while (length < 8 * 1024 ** 2) {
          const next = await reader.read();
          if (next.done) { done = true; break; }
          chunks.push(next.value);
          length += next.value.length;
        }
        if (!length) break;
        const PartNumber = Parts.length + 1;
        const { ETag } = await this.client.send(new UploadPartCommand({ ...upload, PartNumber, Body: Buffer.concat(chunks, length) }));
        Parts.push({ PartNumber, ETag });
      }
      if (Parts.length) {
        await this.client.send(new CompleteMultipartUploadCommand({ ...upload, MultipartUpload: { Parts } }));
      } else {
        await abort();
        await this.client.send(new PutObjectCommand({ ...target, Body: new Uint8Array() }));
      }
    } catch (error) {
      await abort().catch(() => {});
      throw error;
    }
  }

  async copy(from: string, to: string) {
    const CopySource = (this.name + "/" + from).split("/").map(encodeURIComponent).join("/");
    await this.client.send(new CopyObjectCommand({ ...this.address(to), CopySource }));
    forget(this.name + "/" + to);
  }

  private async keys(prefix: string) {
    const names = [];
    for await (const item of this.scan(prefix)) names.push(item.key);
    return names;
  }

  async copyTree(from: string, to: string, validate: (path: string) => string) {
    await mapLimit(await this.keys(from), 16, async key => this.copy(key, to + validate(key.substring(from.length))));
  }

  async remove(key: string) {
    const keys = key.endsWith("/") ? await this.keys(key) : [key];
    await mapLimit(keys, 16, async name => { await this.client.send(new DeleteObjectCommand(this.address(name))); });
    forget(this.name + "/" + key);
  }

  sign(key: string, filename: string, ResponseContentType: string) {
    return getSignedUrl(this.client, new GetObjectCommand({
      ...this.address(key), ResponseContentType, ResponseCacheControl: "private, no-store",
      ResponseContentDisposition: "attachment; filename*=UTF-8''" + encodeURIComponent(filename),
    }), { expiresIn: 300 });
  }
}
