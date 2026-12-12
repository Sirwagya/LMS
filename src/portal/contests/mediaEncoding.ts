export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  // Older WebKit versions still need the bounded conversion below.
  if ("toBase64" in bytes && typeof bytes.toBase64 === "function") {
    return bytes.toBase64() as string;
  }
  return encodeLegacyBytes(bytes);
}

export function encodeLegacyBytes(bytes: Uint8Array): string {
  const chunkSize = 0x2000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(""));
}
