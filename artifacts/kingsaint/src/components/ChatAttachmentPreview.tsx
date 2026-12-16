import { useEffect, useState } from "react";
import { Download, FileText, ExternalLink } from "lucide-react";
import { useAuth } from "@/components/auth-provider";

export type ChatAttachmentFile = {
  objectPath: string;
  name: string;
  size?: number;
  contentType: string;
};

export function ChatAttachmentPreview({ file }: { file: ChatAttachmentFile }) {
  const { token } = useAuth();
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setUrl(null);
    setError(false);
    if (!token) {
      setError(true);
      return;
    }
    fetch("/api/storage" + file.objectPath, {
      headers: { Authorization: "Bearer " + token },
    })
      .then(async response => {
        if (!response.ok) throw new Error("Unable to load attachment");
        return response.blob();
      })
      .then(blob => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => { if (active) setError(true); });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file.objectPath, token]);

  const isImage = file.contentType.startsWith("image/");
  return (
    <div className="mt-2 min-w-0 max-w-full">
      {isImage && url ? (
        <a href={url} target="_blank" rel="noreferrer" aria-label={"Open " + file.name} className="block">
          <img src={url} alt={file.name} loading="lazy" className="block max-w-full max-h-64 rounded-lg object-contain bg-black/10" />
        </a>
      ) : (
        <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-black/10 p-2">
          <FileText className="h-5 w-5 shrink-0" />
          <span className="min-w-0 flex-1 truncate text-xs">{file.name}</span>
          {url && <a href={url} target="_blank" rel="noreferrer" aria-label={"Open " + file.name}><ExternalLink className="h-4 w-4" /></a>}
        </div>
      )}
      <div className="mt-1 flex items-center justify-between gap-3 text-[11px]">
        <span className="min-w-0 truncate opacity-70">{error ? "Attachment unavailable — refresh or sign in again." : file.name}</span>
        {url && (
          <a href={url} download={file.name} className="inline-flex shrink-0 items-center gap-1 underline">
            <Download className="h-3.5 w-3.5" /> Download
          </a>
        )}
      </div>
    </div>
  );
}
