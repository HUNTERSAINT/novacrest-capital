import { createHash, createHmac, randomUUID } from "node:crypto";

type StoredObject = { bucketName: string; objectName: string };

export class ObjectNotFoundError extends Error {
  constructor() {
    super("Object not found");
    this.name = "ObjectNotFoundError";
  }
}

export class StorageReadError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
  ) {
    super(`Storage read failed: ${status} ${code}`);
    this.name = "StorageReadError";
  }
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Storage configuration missing: ${name}`);
  return value;
}

function storageConfig() {
  const endpoint = new URL(requiredEnv("OBJECT_STORAGE_ENDPOINT"));
  const bucketName = requiredEnv("OBJECT_STORAGE_BUCKET");
  const accessKeyId = requiredEnv("OBJECT_STORAGE_ACCESS_KEY_ID");
  const secretAccessKey = requiredEnv("OBJECT_STORAGE_SECRET_ACCESS_KEY");
  const region = process.env.OBJECT_STORAGE_REGION || "auto";
  const urlStyle = process.env.OBJECT_STORAGE_URL_STYLE || "virtual-host";
  const host = urlStyle === "virtual-host" ? `${bucketName}.${endpoint.host}` : endpoint.host;
  return { endpoint, bucketName, accessKeyId, secretAccessKey, region, host, urlStyle };
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac("sha256", key).update(value).digest();
}

function awsEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function signingKey(secret: string, date: string, region: string): Buffer {
  const dateKey = hmac(`AWS4${secret}`, date);
  const regionKey = hmac(dateKey, region);
  const serviceKey = hmac(regionKey, "s3");
  return hmac(serviceKey, "aws4_request");
}

async function signedObjectURL(
  objectName: string,
  method: "GET" | "PUT" | "HEAD",
  ttlSec = 900,
): Promise<string> {
  const cfg = storageConfig();
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = amzDate.slice(0, 8);
  const scope = `${date}/${cfg.region}/s3/aws4_request`;
  const canonicalUri = `/${objectName.split("/").map(awsEncode).join("/")}`;
  const params: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${cfg.accessKeyId}/${scope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(ttlSec),
    "X-Amz-SignedHeaders": "host",
  };
  const canonicalQuery = Object.entries(params)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${awsEncode(key)}=${awsEncode(value)}`)
    .join("&");
  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    `host:${cfg.host}\n`,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    sha256(canonicalRequest),
  ].join("\n");
  const signature = createHmac("sha256", signingKey(cfg.secretAccessKey, date, cfg.region))
    .update(stringToSign)
    .digest("hex");
  const protocol = cfg.endpoint.protocol;
  return `${protocol}//${cfg.host}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export class ObjectStorageService {
  private privateDir(): { bucketName: string; prefix: string } {
    const raw = requiredEnv("PRIVATE_OBJECT_DIR").replace(/^\/+|\/+$/g, "");
    const slash = raw.indexOf("/");
    if (slash < 1 || slash === raw.length - 1) {
      throw new Error("PRIVATE_OBJECT_DIR must be /bucket-name/private-prefix");
    }
    return { bucketName: raw.slice(0, slash), prefix: raw.slice(slash + 1) };
  }

  async searchPublicObject(filePath: string): Promise<StoredObject | null> {
    const paths = (process.env.PUBLIC_OBJECT_SEARCH_PATHS || "")
      .split(",")
      .map((value) => value.trim().replace(/^\/+|\/+$/g, ""))
      .filter(Boolean);
    for (const path of paths) {
      const slash = path.indexOf("/");
      if (slash < 1) continue;
      const bucketName = path.slice(0, slash);
      const prefix = path.slice(slash + 1);
      const objectName = `${prefix}/${filePath.replace(/^\/+/, "")}`;
      try {
        const url = await signedObjectURL(objectName, "HEAD", 60);
        const response = await fetch(url);
        if (response.ok) return { bucketName, objectName };
      } catch {
        // Try the next configured public-object search path.
      }
    }
    return null;
  }

  async getObjectEntityUploadURL(userId?: string | number): Promise<string> {
    const { bucketName, prefix } = this.privateDir();
    const safeUserId = String(userId || "unassigned").replace(/[^a-zA-Z0-9_-]/g, "");
    const objectName = `${prefix}/users/${safeUserId}/uploads/${randomUUID()}`;
    if (bucketName !== storageConfig().bucketName) {
      throw new Error("Private object directory bucket does not match configured storage bucket");
    }
    return signedObjectURL(objectName, "PUT", 900);
  }

  normalizeObjectEntityPath(rawPath: string): string {
    const { prefix } = this.privateDir();
    const url = new URL(rawPath);
    const objectName = decodeURIComponent(url.pathname.replace(/^\//, ""));
    const prefixWithSlash = `${prefix}/`;
    if (!objectName.startsWith(prefixWithSlash)) {
      throw new Error("Uploaded object path is outside the private storage directory");
    }
    return `/objects/${objectName.slice(prefixWithSlash.length)}`;
  }

  async getObjectEntityFile(objectPath: string): Promise<StoredObject> {
    if (!objectPath.startsWith("/objects/")) throw new ObjectNotFoundError();
    const { bucketName, prefix } = this.privateDir();
    const relativePath = objectPath.slice("/objects/".length);
    if (!relativePath || relativePath.includes("..")) throw new ObjectNotFoundError();
    // No separate HEAD check: downloadObject's GET reports missing or refused files.
    return { bucketName, objectName: `${prefix}/${relativePath}` };
  }

  async downloadObject(file: StoredObject, cacheTtlSec = 300): Promise<Response> {
    const url = await signedObjectURL(file.objectName, "GET", 300);
    const stored = await fetch(url);
    if (stored.status === 404) throw new ObjectNotFoundError();
    if (!stored.ok) {
      // S3 errors carry the reason in an XML <Code> element, e.g. AccessDenied.
      const body = await stored.text().catch(() => "");
      const code = /<Code>([A-Za-z0-9]+)<\/Code>/.exec(body)?.[1] ?? "Unknown";
      throw new StorageReadError(stored.status, code);
    }
    const headers = new Headers();
    headers.set("Content-Type", stored.headers.get("content-type") || "application/octet-stream");
    headers.set("Cache-Control", `private, max-age=${cacheTtlSec}`);
    const length = stored.headers.get("content-length");
    if (length) headers.set("Content-Length", length);
    return new Response(stored.body, { status: 200, headers });
  }
}
