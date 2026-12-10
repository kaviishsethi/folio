"use client";
import { DotCanvas } from "@/components/DotCanvas";
import { ring } from "@/lib/dots";

/** The dot-ring logo mark; client-side because the dot field is a function. */
export function BrandMark({ className }: { className?: string }) {
  return <DotCanvas field={ring} className={className} />;
}
