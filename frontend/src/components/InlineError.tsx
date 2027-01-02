export function InlineError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="rounded-lg border border-[#FB7185]/30 bg-[#FB7185]/10 px-4 py-3 text-xs text-[#FB7185] flex items-center justify-between gap-3">
      <span>{message}</span>
      <button onClick={onRetry} className="underline hover:opacity-80 flex-shrink-0">
        Retry
      </button>
    </div>
  );
}
