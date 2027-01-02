/**
 * ExportButton — downloads the forensic investigation as a Markdown file.
 * Requirements: 7.1, 7.2, 7.3, 7.4, 7.5
 */

import { useState } from "react";
import { Download, Loader2, Check } from "lucide-react";
import { InlineError } from "./InlineError";
import { api, readErrorMessage } from "../api";

interface ExportButtonProps {
  anomalyId: number;
  symbol: string;
  date: string;
}

type Status = "idle" | "loading" | "done" | "error";

export function ExportButton({ anomalyId, symbol, date }: ExportButtonProps) {
  const [status, setStatus] = useState<Status>("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [clipboardText, setClipboardText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function handleExport() {
    setStatus("loading");
    setErrorMsg(null);
    setClipboardText(null);

    try {
      const response = await api.exportInvestigation(anomalyId);

      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }

      // Extract filename from Content-Disposition header, fall back when CORS
      // or absence prevents reading it (Req 7.1).
      const disposition = response.headers.get("Content-Disposition");
      const match = disposition?.match(/filename="([^"]+)"/);
      const filename = match?.[1] ?? `signaltrace-investigation-${anomalyId}.md`;

      const blob = await response.blob();

      // Offer clipboard copy when the API is available (Req 7.5).
      if (navigator.clipboard) {
        const text = await blob.text();
        setClipboardText(text);
      }

      // Programmatic download via a transient hidden anchor.
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      setStatus("done");
      setTimeout(() => setStatus("idle"), 2500);
    } catch (err) {
      setStatus("error");
      setErrorMsg(err instanceof Error ? err.message : "Export failed");
    }
  }

  async function handleCopy() {
    if (!clipboardText) return;
    try {
      await navigator.clipboard.writeText(clipboardText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard write refused — silently ignore.
    }
  }

  const isLoading = status === "loading";

  const buttonBase =
    "inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-xs font-semibold transition";

  const buttonStyle =
    isLoading
      ? `${buttonBase} border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[rgba(255,255,255,0.4)] opacity-50 cursor-not-allowed`
      : `${buttonBase} border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[rgba(255,255,255,0.85)] hover:bg-[var(--bg-elevated)] hover:border-[rgba(255,255,255,0.12)]`;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        {/* Primary download button */}
        <button
          onClick={handleExport}
          disabled={isLoading}
          className={buttonStyle}
          title={`Export investigation for ${symbol} on ${date}`}
        >
          {isLoading ? (
            <>
              <Loader2 size={14} className="animate-spin" />
              Exporting...
            </>
          ) : status === "done" ? (
            <>
              <Check size={14} className="text-[#10B981]" />
              <span className="text-[#10B981]">Downloaded</span>
            </>
          ) : (
            <>
              <Download size={14} />
              Export Markdown (.md)
            </>
          )}
        </button>

        {/* Clipboard copy button — only visible when blob text is ready (Req 7.5) */}
        {clipboardText !== null && navigator.clipboard && (
          <button
            onClick={handleCopy}
            className={`${buttonBase} border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[rgba(255,255,255,0.7)] hover:bg-[var(--bg-elevated)]`}
            title="Copy markdown to clipboard"
          >
            {copied ? (
              <>
                <Check size={14} className="text-[#10B981]" />
                <span className="text-[#10B981]">Copied</span>
              </>
            ) : (
              "Copy"
            )}
          </button>
        )}
      </div>

      {/* Inline error with retry (Req 7.4) */}
      {status === "error" && errorMsg && (
        <InlineError message={errorMsg} onRetry={handleExport} />
      )}
    </div>
  );
}
