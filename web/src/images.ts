/** Redraws a picture smaller. This also removes hidden details such as where it was taken. */
export async function shrink(file: Blob, side: number, maxBytes: number): Promise<Blob> {
  let picture: ImageBitmap;
  try { picture = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { throw new Error('That file could not be opened. Choose a JPG, PNG or WebP picture.'); }
  const canvas = document.createElement('canvas');
  for (let longest = side; ; longest = Math.round(longest * .75)) {
    const k = Math.min(1, longest / Math.max(picture.width, picture.height));
    canvas.width = Math.max(1, Math.round(picture.width * k));
    canvas.height = Math.max(1, Math.round(picture.height * k));
    const c = canvas.getContext('2d')!;
    c.imageSmoothingQuality = 'high';
    c.fillStyle = '#fff';
    c.fillRect(0, 0, canvas.width, canvas.height);
    c.drawImage(picture, 0, 0, canvas.width, canvas.height);
    for (const quality of [.84, .7, .55]) {
      const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', quality));
      if (blob && blob.size <= maxBytes) { picture.close(); return blob; }
    }
  }
}
export const toBase64 = (blob: Blob) => new Promise<string>((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1]!);
  r.onerror = () => no(r.error);
  r.readAsDataURL(blob);
});
export const asImage = (base64: string) => 'data:image/jpeg;base64,' + base64;
export function fromBase64(base64: string) {
  const raw = atob(base64), bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new Blob([bytes], { type: 'image/jpeg' });
}
export const photoUrl = (id: string) => '/api/post-photos/' + id;
export async function loadPhoto(id: string) {
  const res = await fetch(photoUrl(id));
  if (!res.ok) throw new Error('The photo could not be loaded.');
  return res.blob();
}
