import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

const TOKEN_KEY = "novacrest_token";
// Only these are displayed. Anything else (e.g. HTML or SVG) could run script as the admin.
const VIEWABLE = /^(image\/(jpeg|png|webp|gif|heic|heif)|application\/pdf)$/;

/** Shows a private payment receipt, fetched with the admin's login token. */
export function ReceiptViewer({ objectPath }: { objectPath: string }) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<{ url: string; type: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setError(null);
    // The path is supplied by the depositing user, so only accept our own storage paths.
    if (!/^\/objects\/[A-Za-z0-9_\/-]+$/.test(objectPath)) {
      setError("This receipt link is not a valid upload. Do not approve without checking.");
      return;
    }

    let cancelled = false;
    let url: string | null = null;
    fetch(`/api/storage${objectPath}`, {
      headers: { Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY) ?? ""}` },
    })
      .then(async (res) => {
        if (!res.ok) {
          const body: { error?: string } = await res.json().catch(() => ({}));
          throw new Error(res.status === 404 ? "Receipt file not found in storage." : body.error || `Could not load receipt (HTTP ${res.status}).`);
        }
        const blob = await res.blob();
        if (!VIEWABLE.test(blob.type)) throw new Error("This file is not an image or PDF, so it was not opened.");
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setFile({ url, type: blob.type });
      })
      .catch((err: Error) => { if (!cancelled) setError(err.message); });

    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [open, objectPath]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className="block mt-2 text-xs font-semibold text-primary underline underline-offset-2">
        View transaction screenshot / receipt
      </DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-auto">
        <DialogHeader>
          <DialogTitle>Payment receipt</DialogTitle>
          <DialogDescription>Check the receipt before approving the deposit.</DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="text-sm text-red-400">{error}</p>
        ) : !file ? (
          <p className="text-sm text-muted-foreground">Loading receipt…</p>
        ) : (
          <>
            {file.type === "application/pdf" ? (
              <iframe src={file.url} title="Payment receipt" className="w-full h-[60vh]" />
            ) : (
              <img src={file.url} alt="Payment receipt" className="w-full h-auto" />
            )}
            <a
              href={file.url}
              download={`receipt.${file.type.split("/")[1]}`}
              className="text-sm text-primary underline underline-offset-2"
            >
              Download receipt
            </a>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
