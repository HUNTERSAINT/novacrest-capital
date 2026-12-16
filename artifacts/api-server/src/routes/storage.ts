import { Readable } from "stream";
import express, { Router, type IRouter, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, chatMessagesTable, chatSessionsTable } from "@workspace/db";
import { requireAuth } from "../middlewares/auth.js";
import { ObjectNotFoundError, ObjectStorageService, StorageReadError } from "../lib/objectStorage.js";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

const RequestUploadUrlBody = z.object({
  name: z.string().min(1).max(255),
  size: z.number().int().positive(),
  contentType: z.string().min(1).max(150),
});

/**
 * POST /storage/uploads/request-url
 * Request a presigned URL for file upload. Requires auth.
 */
router.post(
  "/storage/uploads/request-url",
  requireAuth,
  async (req: Request, res: Response) => {
    const parsed = RequestUploadUrlBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Missing or invalid required fields" });
      return;
    }

    try {
      const { name, size, contentType } = parsed.data;
      if (size > 10 * 1024 * 1024) {
        res.status(400).json({ error: "Receipt must not exceed 10 MB." });
        return;
      }
      if (typeof req.userId !== "number") {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }
      const uploadURL = await objectStorageService.getObjectEntityUploadURL(req.userId);
      const objectPath = objectStorageService.normalizeObjectEntityPath(uploadURL);

      res.json({ uploadURL, objectPath, metadata: { name, size, contentType } });
    } catch (error) {
      req.log.error({ err: error }, "Error generating upload URL");
      res.status(500).json({ error: "Failed to generate upload URL" });
    }
  },
);

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ALLOWED_UPLOAD_TYPE = /^(image\/(jpeg|png|webp|gif|heic|heif)|application\/pdf|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document|application\/msword|text\/plain)$/;
const readUploadBody = express.raw({ type: () => true, limit: MAX_UPLOAD_BYTES });

/**
 * PUT /storage/uploads/direct
 * Receive the file itself and store it server-side, so the browser never has to
 * reach the storage bucket (no bucket CORS rules needed). Requires auth.
 */
router.put(
  "/storage/uploads/direct",
  requireAuth,
  (req: Request, res: Response, next: NextFunction) => {
    readUploadBody(req, res, (error?: unknown) => {
      if ((error as { type?: string } | undefined)?.type === "entity.too.large") {
        res.status(413).json({ error: "File must not exceed 10 MB." });
        return;
      }
      next(error);
    });
  },
  async (req: Request, res: Response) => {
    if (typeof req.userId !== "number") {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const contentType = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    if (!ALLOWED_UPLOAD_TYPE.test(contentType)) {
      res.status(415).json({ error: "Only images, PDF, DOC/DOCX, and TXT files are allowed." });
      return;
    }
    const body: unknown = req.body;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      res.status(400).json({ error: "The file is empty." });
      return;
    }

    try {
      const uploadURL = await objectStorageService.getObjectEntityUploadURL(req.userId);
      const stored = await fetch(uploadURL, {
        method: "PUT",
        headers: { "Content-Type": contentType },
        body: new Uint8Array(body),
        signal: AbortSignal.timeout(60_000),
      });
      if (!stored.ok) {
        const detail = (await stored.text().catch(() => "")).slice(0, 500);
        req.log.error({ status: stored.status, detail }, "Storage rejected upload");
        res.status(502).json({ error: `Storage rejected the upload (HTTP ${stored.status}).` });
        return;
      }
      res.json({ objectPath: objectStorageService.normalizeObjectEntityPath(uploadURL) });
    } catch (error) {
      req.log.error({ err: error }, "Error uploading file to storage");
      res.status(502).json({ error: "Could not reach file storage. Please try again." });
    }
  },
);

/**
 * GET /storage/public-objects/*
 * Serve public assets unconditionally.
 */
router.get("/storage/public-objects/*filePath", async (req: Request, res: Response) => {
  try {
    const raw = req.params.filePath;
    const filePath = Array.isArray(raw) ? raw.join("/") : raw;
    const file = await objectStorageService.searchPublicObject(filePath);
    if (!file) {
      res.status(404).json({ error: "File not found" });
      return;
    }
    const response = await objectStorageService.downloadObject(file);
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    if (response.body) {
      Readable.fromWeb(response.body as ReadableStream<Uint8Array>).pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    req.log.error({ err: error }, "Error serving public object");
    res.status(500).json({ error: "Failed to serve public object" });
  }
});

/**
 * GET /storage/objects/*
 * Private uploaded objects are readable only by their owner or an admin.
 */
router.get("/storage/objects/*path", requireAuth, async (req: Request, res: Response) => {
  try {
    const raw = req.params.path;
    const wildcardPath = Array.isArray(raw) ? raw.join("/") : raw;
    if (typeof req.userId !== "number") {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const objectPath = `/objects/${wildcardPath}`;
    const isOwner = wildcardPath.startsWith(`users/${req.userId}/`);
    const isAdmin = req.userRole === "admin";
    let isChatParticipant = false;
    if (!isOwner && !isAdmin) {
      const chatMessages = await db.select({ attachments: chatMessagesTable.attachments })
        .from(chatMessagesTable)
        .innerJoin(chatSessionsTable, eq(chatMessagesTable.sessionId, chatSessionsTable.id))
        .where(eq(chatSessionsTable.userId, req.userId));
      isChatParticipant = chatMessages.some(row =>
        (row.attachments ?? []).some(attachment => attachment.objectPath === objectPath)
      );
    }
    if (!isOwner && !isAdmin && !isChatParticipant) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    const objectFile = await objectStorageService.getObjectEntityFile(objectPath);
    const response = await objectStorageService.downloadObject(objectFile);
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    if (response.body) {
      Readable.fromWeb(response.body as ReadableStream<Uint8Array>).pipe(res);
    } else {
      res.end();
    }
  } catch (error) {
    if (error instanceof StorageReadError) {
      req.log.error({ status: error.status, code: error.code, path: req.params.path }, `Storage refused to read object: ${error.status} ${error.code}`);
      res.status(502).json({ error: `Storage refused to read the file (HTTP ${error.status}, ${error.code}).` });
      return;
    }
    if (error instanceof ObjectNotFoundError) {
      req.log.warn({ path: req.params.path }, "Object missing from storage");
      res.status(404).json({ error: "Object not found" });
      return;
    }
    req.log.error({ err: error }, "Error serving object");
    res.status(500).json({ error: "Failed to serve object" });
  }
});

export default router;
