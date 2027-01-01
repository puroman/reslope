import sharp from "sharp";
import { readFileSync, writeFileSync } from "node:fs";

import identity from "../packages/contracts/src/identity.json" with { type: "json" };
import { drawings } from "./design/icons.mjs";
import { markColor } from "../packages/contracts/src/look.mjs";

/** The dots in the layered icon: the middle and the radius of each. The flat icons for phones show the same ones. */
const dots = [...readFileSync("apps/mobile/assets/Reslope.icon/Assets/0-dots.svg", "utf8").matchAll(/M(\d+) (\d+)a(\d+) /g)].map(([, x, y, r]) => [Number(x) + Number(r), Number(y), Number(r)]);
const { square, phone, android, androidGlass, androidCanvas, iconSvg, social, badge, small } = drawings({ ...identity, color: markColor(identity.color), dots });
/** The layered icon is glass, which only Icon Composer draws. Its export is icon.png, and Android gets the shapes cut out of it. A mark in one color has no glass version, so both are drawn flat. */
const glass = typeof identity.mark !== "string";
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
writeFileSync("public/apple-icon.png", await png(phone(180)));
writeFileSync("public/favicon.ico", ico(await Promise.all([16, 32, 48].map(async (size) => ({ size, data: await png(small(size)) })))));
if (!glass) writeFileSync("apps/mobile/assets/icon.png", await sharp(Buffer.from(phone(1024))).removeAlpha().png({ compressionLevel: 9 }).toBuffer());
writeFileSync("apps/mobile/assets/icon-android.png", await png(glass ? androidGlass(1024, readFileSync("apps/mobile/assets/icon.png")) : android(1024)));
writeFileSync("apps/mobile/assets/icon-android-canvas.png", await png(androidCanvas(1024)));
writeFileSync("apps/mobile/assets/icon-android-mono.png", await png(android(1024, "#ffffff")));
writeFileSync("apps/mobile/assets/shortcuts/reslope.png", await png(square(192)));
console.log("brand assets written");
