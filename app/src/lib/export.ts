/** Export helpers shared by Atlas/Lab/Compare: file downloads, clipboard,
 *  share links, and the methodology citation snippet. */

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export const downloadText = (text: string, filename: string, type = 'text/csv;charset=utf-8') =>
  downloadBlob(new Blob([text], { type }), filename);

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Absolute URL of the current hash route — the shareable link. */
export const shareUrl = (): string => location.href;

export function citationSnippet(updatedAt?: string): string {
  const when = updatedAt ? ` Data updated ${updatedAt}.` : '';
  return (
    'World Street Rarity — cross-country street-name rarity, lengths, ML road widths, and historical age. ' +
    'Sources: Overture Maps / OpenStreetMap street names; Microsoft Road Detections (ODbL) for ML road widths; ' +
    'Wikidata for founding years and cross-language name concepts. Rarity is measured within each country ' +
    '(default 1/√n per name); OpenStreetMap coverage varies by place, so city rankings use a ≥500-street ' +
    `default filter.${when} ${shareUrl()}`
  );
}

/** Render an SVG element to a PNG download (distributions, radar). */
export function downloadSvgPng(svg: SVGSVGElement, filename: string, scale = 2): void {
  const xml = new XMLSerializer().serializeToString(svg);
  const img = new Image();
  const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = (svg.viewBox.baseVal.width || img.width) * scale;
    canvas.height = (svg.viewBox.baseVal.height || img.height) * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#0e141c';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    canvas.toBlob((blob) => { if (blob) downloadBlob(blob, filename); }, 'image/png');
  };
  img.src = url;
}
