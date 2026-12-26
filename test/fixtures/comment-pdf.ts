/** A letter-size page with one line near its top left. Rotation is inherited from the page tree.
    `links` go on the first page: a rectangle and either a web address or the number of a page. */
export function buildCommentPdf(count: number, rotation: 0 | 90 | 180 | 270 = 0, links: [rect: string, to: string | number][] = []): Uint8Array<ArrayBuffer> {
  // All text is ASCII, so character offsets are byte offsets throughout.
  let pdf = "%PDF-1.5\n";
  const index = ["0000000000 65535 f "];
  function add(contents: string) {
    const id = index.length;
    index.push(String(pdf.length).padStart(10, "0") + " 00000 n ");
    pdf += `${id} 0 obj\n${contents}\nendobj\n`;
    return id + " 0 R";
  }

  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const pages = Array.from({ length: count }, (_, i) => {
    const text = `BT /Label 24 Tf 60 700 Td (Page ${i + 1} of ${count}) Tj ET`;
    return add(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
  });
  const treeId = index.length + pages.length;
  const annotations = links.map(([rect, to]) => `<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${rect}] ${typeof to === "string"
    ? `/A << /S /URI /URI (${to}) >>` : `/Dest [${treeId - count + to - 1} 0 R /XYZ 0 400 null]`} >>`);
  const children = pages.map((stream, i) => add(`<< /Type /Page /Parent ${treeId} 0 R /Contents ${stream}${i || !links.length ? "" : ` /Annots [${annotations.join(" ")}]`} >>`));
  const tree = add(`<< /Type /Pages /Count ${count} /Kids [${children.join(" ")}]
    /MediaBox [0 0 612 792] /Rotate ${rotation} /Resources << /Font << /Label ${font} >> >> >>`);
  const root = add(`<< /Type /Catalog /Pages ${tree} >>`);
  const trailer = `xref\n0 ${index.length}\n${index.join("\n")}\ntrailer\n<< /Root ${root} /Size ${index.length} >>`;
  return new TextEncoder().encode(`${pdf}${trailer}\nstartxref\n${pdf.length}\n%%EOF\n`);
}
