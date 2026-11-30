"use client";
import Image, { type ImageProps } from "next/image";
import { ImageOff } from "lucide-react";
import { useState } from "react";

// Renders a neutral placeholder if the image genuinely cannot load (expired URL, deleted object, network error).
export function SafeImage({ alt, onError, ...props }: ImageProps) {
  const [failed, setFailed] = useState(false);
  if (failed || !props.src) return <div className="photo-placeholder image-fallback" role="img" aria-label="Photograph unavailable"><ImageOff aria-hidden="true" /></div>;
  return <Image alt={alt} onError={e => { setFailed(true); onError?.(e); }} {...props} />;
}
