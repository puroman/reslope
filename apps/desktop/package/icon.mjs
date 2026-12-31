import sharp from "sharp";

/** The names that macOS has for the sizes of a picture, in pixels. */
const sizes = { ic11: 32, ic12: 64, ic07: 128, ic13: 256, ic08: 256, ic14: 512, ic09: 512, ic10: 1024 };

/** The app's icon for macOS before 26, from one picture of 1024 pixels. An .icns file is only a list of pictures, each with a name and its length. */
export async function macIcon(picture) {
  const part = (name, body) => {
    const head = Buffer.alloc(8);
    head.write(name, "latin1");
    head.writeUInt32BE(body.length + 8, 4);
    return Buffer.concat([head, body]);
  };
  return part("icns", Buffer.concat(await Promise.all(Object.entries(sizes).map(async ([name, size]) => part(name, await sharp(picture).resize(size).png().toBuffer())))));
}
