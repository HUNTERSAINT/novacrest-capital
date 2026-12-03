import { useCallback, useState } from 'react';

interface UploadMetadata {
  name: string;
  size: number;
  contentType: string;
}

interface UploadResponse {
  objectPath: string;
  metadata: UploadMetadata;
}

interface UseUploadOptions {
  /** Base path where object storage routes are mounted (default: "/api/storage") */
  basePath?: string;
  /** Extra headers to send with the upload (e.g. Authorization) */
  requestHeaders?: Record<string, string>;
  onSuccess?: (response: UploadResponse) => void;
  onError?: (error: Error) => void;
}

/**
 * React hook for file uploads.
 *
 * The file is sent to our own API, which stores it. The browser never talks to
 * the storage bucket directly.
 */
export function useUpload(options: UseUploadOptions = {}) {
  const basePath = options.basePath ?? '/api/storage';
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [progress, setProgress] = useState(0);

  const sendFile = useCallback(
    (file: File): Promise<UploadResponse> =>
      new Promise((resolve, reject) => {
        const contentType = file.type || 'application/octet-stream';
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', `${basePath}/uploads/direct`, true);
        xhr.timeout = 120_000;
        for (const [key, value] of Object.entries(options.requestHeaders ?? {})) {
          xhr.setRequestHeader(key, value);
        }
        xhr.setRequestHeader('Content-Type', contentType);
        xhr.upload.onprogress = (event) => {
          // Hold at 95% until the server confirms the file is stored.
          if (event.lengthComputable) setProgress(Math.round((event.loaded / event.total) * 95));
        };
        xhr.onload = () => {
          let data: { objectPath?: string; error?: string } = {};
          try {
            data = JSON.parse(xhr.responseText);
          } catch {
            // Non-JSON response; handled below.
          }
          if (xhr.status >= 200 && xhr.status < 300 && data.objectPath) {
            resolve({
              objectPath: data.objectPath,
              metadata: { name: file.name, size: file.size, contentType },
            });
          } else {
            reject(new Error(data.error || `Upload failed (HTTP ${xhr.status}). Please retry.`));
          }
        };
        xhr.onerror = () => reject(new Error('Network error during upload. Check your connection and retry.'));
        xhr.ontimeout = () => reject(new Error('Upload timed out after 2 minutes. Try a smaller file or a more stable connection.'));
        xhr.onabort = () => reject(new Error('Upload was cancelled.'));
        xhr.send(file);
      }),
    [basePath, options.requestHeaders],
  );

  const uploadFile = useCallback(
    async (file: File): Promise<UploadResponse | null> => {
      setIsUploading(true);
      setError(null);
      setProgress(0);

      try {
        const uploadResponse = await sendFile(file);
        setProgress(100);
        options.onSuccess?.(uploadResponse);
        return uploadResponse;
      } catch (err) {
        const uploadError = err instanceof Error ? err : new Error('Upload failed');
        setError(uploadError);
        options.onError?.(uploadError);
        return null;
      } finally {
        setIsUploading(false);
      }
    },
    [sendFile, options],
  );

  return { uploadFile, isUploading, error, progress };
}
