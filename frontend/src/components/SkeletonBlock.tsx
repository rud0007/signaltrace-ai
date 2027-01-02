import React from 'react';

interface SkeletonBlockProps {
  height?: string;    // e.g. "h-4", "h-8", "h-10" — Tailwind height class
  width?: string;     // e.g. "w-full", "w-24" — Tailwind width class
  className?: string; // additional classes
}

export function SkeletonBlock({
  height = 'h-4',
  width = 'w-full',
  className = '',
}: SkeletonBlockProps): React.ReactElement {
  return (
    <div
      className={`animate-pulse rounded bg-slate-500/15 ${height} ${width} ${className}`}
    />
  );
}
