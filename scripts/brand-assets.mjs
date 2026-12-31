import sharp from "sharp";
import { writeFileSync } from "node:fs";

import identity from "../packages/contracts/src/identity.json" with { type: "json" };
import { drawings } from "./design/icons.mjs";
import { markColor } from "./design/palette.mjs";

const { square, iconSvg, social, badge, small } = drawings({ ...identity, color: markColor(identity.color) });
const png = (svg) => sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();

function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, data }, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, e); header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt16LE(1, e + 4); header.writeUInt16LE(32, e + 6);
    header.writeUInt32LE(data.length, e + 8); header.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map((image) => image.data)]);
}

writeFileSync("public/icon.svg", iconSvg);
writeFileSync("public/brand/social.png", await png(social));
writeFileSync("public/brand/og-badge.png", await png(badge));
writeFileSync("public/icon.png", await png(square(256)));
writeFileSync("public/apple-icon.png", await png(square(180, { radius: 0 })));
writeFileSync("public/favicon.ico", ico(await Promise.all([16, 32, 48].map(async (size) => ({ size, data: await png(small(size)) })))));
console.log("brand assets written");
