import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { globSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

const at = join(dirname(dirname(fileURLToPath(import.meta.url))), "modules/photo-picker"), kotlin = join(at, "android/src/main/java/dev/reslope/photopicker");
/** The size of a photo, and how many pixels of a side become one. */
const sizes = [[1, 1, 1], [4000, 4000, 1], [4032, 3024, 1], [4001, 4000, 2], [5712, 4284, 2], [8064, 6048, 2], [8192, 1900, 1], [8194, 10, 2], [100, 20_000, 4], [16_320, 12_240, 4], [60_000, 60_000, 16]] as const;
const asked = sizes.map(([width, height]) => `${width}x${height}`), told = sizes.map(([, , by]) => by);

it("have one rule for the size on both systems, which a server takes", async () => {
  for (const [width, height, by] of sizes) assert.ok(Math.max(width, height) / by <= 8192 && width / by * (height / by) <= 16_000_000);
  const [swift, android] = await Promise.all([readFile(join(at, "ios/Photo.swift"), "utf8"), readFile(join(kotlin, "Photo.kt"), "utf8")]);
  for (const text of [swift, android]) for (const limit of [/5 \* 1024 \* 1024/, /16_000_000/, /8192/]) assert.match(text, limit);
});

// It draws photos of its own with a place, a camera and a turn in them, and says what the module makes of each.
const program = `import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers
@main struct Main { static func main() throws {
  let folder = URL(fileURLWithPath: CommandLine.arguments[1])
  let sizes = CommandLine.arguments.dropFirst(2).map { size -> Int in let sides = size.split(separator: "x").map { Int($0)! }; return shrink(sides[0], sides[1]) }
  let hidden: [CFString: Any] = [kCGImagePropertyGPSDictionary: [kCGImagePropertyGPSLatitude: 13.7, kCGImagePropertyGPSLatitudeRef: "N", kCGImagePropertyGPSLongitude: 100.5, kCGImagePropertyGPSLongitudeRef: "E"], kCGImagePropertyTIFFDictionary: [kCGImagePropertyTIFFMake: "HIDDENCAM"], kCGImagePropertyExifDictionary: [kCGImagePropertyExifDateTimeOriginal: "2026:01:02 03:04:05", kCGImagePropertyExifUserComment: "HIDDENWORDS"], kCGImagePropertyOrientation: 6]
  func put(_ name: String, _ type: UTType, _ width: Int, _ height: Int, noise: Bool = false, more: [CFString: Any] = [:]) -> URL {
    let page = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    if noise { let all = page.data!.assumingMemoryBound(to: UInt8.self); for at in 0..<width * height * 4 { all[at] = at % 4 == 3 ? 255 : UInt8.random(in: 0...255) } }
    else { page.setFillColor(CGColor(red: 1, green: 0, blue: 0, alpha: 1)); page.fill(CGRect(x: 0, y: 0, width: width / 2, height: height)) }
    let file = folder.appendingPathComponent(name), out = CGImageDestinationCreateWithURL(file as CFURL, type.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(out, page.makeImage()!, more as CFDictionary)
    guard CGImageDestinationFinalize(out) else { fatalError(name) }
    return file
  }
  func about(_ data: Data) -> [String: Any] { CGImageSourceCopyPropertiesAtIndex(CGImageSourceCreateWithData(data as CFData, nil)!, 0, nil) as! [String: Any] }
  func colour(_ data: Data, _ x: Double, _ y: Double) -> [Int] {
    let picture = CGImageSourceCreateImageAtIndex(CGImageSourceCreateWithData(data as CFData, nil)!, 0, nil)!; var one = [UInt8](repeating: 0, count: 4)
    let page = CGContext(data: &one, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    page.draw(picture, in: CGRect(x: -x * Double(picture.width), y: (y - 1) * Double(picture.height), width: Double(picture.width), height: Double(picture.height)))
    return one.map { Int(($0 / 51) * 51) }
  }
  try Data("no picture".utf8).write(to: folder.appendingPathComponent("text"))
  let photos = [put("turned", .jpeg, 400, 200, more: hidden), put("clear", .png, 300, 200, more: hidden), put("heic", .heic, 400, 200, more: hidden), put("large", .png, 5000, 4000, noise: true), put("long", .jpeg, 9000, 60), folder.appendingPathComponent("text")]
  let made = photos.map { photo -> [String: Any] in
    guard let (bytes, type) = remake(photo) else { return [:] }
    let was = (try? Data(contentsOf: photo)) ?? Data(), now = about(bytes), hides = { (data: Data) in data.range(of: Data("HIDDEN".utf8)) != nil || about(data)["{GPS}"] != nil }
    return ["type": type, "size": bytes.count, "width": now["PixelWidth"]!, "height": now["PixelHeight"]!, "turn": now["Orientation"] ?? 1, "hid": hides(was), "hides": hides(bytes), "top": colour(bytes, 0.25, 0.25), "bottom": colour(bytes, 0.75, 0.75)]
  }
  print(String(data: try JSONSerialization.data(withJSONObject: ["sizes": sizes, "made": made]), encoding: .utf8)!)
} }
`;

it("are drawn anew on an iPhone: upright, small enough and without place, time and camera", { skip: !process.env.PHOTO_PICKER_TEST || process.platform !== "darwin", timeout: 120_000 }, async () => {
  const work = await mkdtemp(join(tmpdir(), "photo-picker-"));
  try {
    await writeFile(join(work, "Program.swift"), program);
    execFileSync("swiftc", ["-O", "-parse-as-library", "-o", join(work, "program"), join(at, "ios/Photo.swift"), join(work, "Program.swift")], { stdio: "pipe" });
    const { sizes, made } = JSON.parse(execFileSync(join(work, "program"), [work, ...asked], { encoding: "utf8", maxBuffer: 2 ** 24 })) as { sizes: number[]; made: Record<string, unknown>[] };
    assert.deepEqual(sizes, told);
    const [turned, clear, heic, large, long, text] = made;
    for (const photo of [turned, clear, heic]) assert.deepEqual([photo!.hid, photo!.hides, photo!.turn], [true, false, 1]);
    // Turned to the right, what was at the left is at the top.
    for (const photo of [turned, heic]) assert.deepEqual([photo!.type, photo!.width, photo!.height], ["image/jpeg", 200, 400]);
    assert.deepEqual([(turned!.top as number[])[1], (turned!.bottom as number[])[1]], [0, 255]);
    assert.deepEqual([clear!.type, clear!.top, clear!.bottom], ["image/png", [255, 0, 0, 255], [0, 0, 0, 0]]);
    assert.deepEqual([large!.type, large!.width, large!.height, (large!.size as number) <= 5 * 1024 * 1024], ["image/jpeg", 2500, 2000, true]);
    assert.deepEqual([long!.width, long!.height, text], [4500, 30, {}]);
  } finally { await rm(work, { recursive: true }); }
});

const jar = (...names: string[]) => names.map(name => {
  const found = globSync(join(homedir(), ".gradle/caches/modules-2/files-2.1", name.replace(":", "/"), "*/*", `${name.split(":")[1]}-*.jar`)).filter(file => !/-sources\.jar$/.test(file)).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1);
  assert.ok(found, `${name} is not in Gradle's cache: build the Android app first`);
  return found;
}).join(delimiter);

/** What the rules in `Photo.kt` say to this `main`, on the JVM alone. */
async function android(main: string, ...told: string[]) {
  const work = await mkdtemp(join(tmpdir(), "photo-picker-")), java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin/java") : "java", needed = jar("org.jetbrains.kotlin:kotlin-stdlib");
  try {
    await writeFile(join(work, "Main.kt"), `package dev.reslope.photopicker\nfun main(told: Array<String>) = println(${main})\n`);
    execFileSync(java, ["-cp", jar("org.jetbrains.kotlin:kotlin-compiler-embeddable", "org.jetbrains.kotlin:kotlin-stdlib", "org.jetbrains.kotlin:kotlin-script-runtime", "org.jetbrains.kotlin:kotlin-reflect", "org.jetbrains.kotlin:kotlin-daemon-embeddable", "org.jetbrains.kotlinx:kotlinx-coroutines-core-jvm", "org.jetbrains:annotations"),
      "org.jetbrains.kotlin.cli.jvm.K2JVMCompiler", "-no-stdlib", "-no-reflect", "-nowarn", "-cp", needed, "-d", join(work, "out"), join(kotlin, "Photo.kt"), join(work, "Main.kt")], { stdio: "pipe" });
    return JSON.parse(execFileSync(java, ["-cp", [join(work, "out"), needed].join(delimiter), "dev.reslope.photopicker.MainKt", ...told], { encoding: "utf8" })) as unknown;
  } finally { await rm(work, { recursive: true }); }
}

it("get the same size on Android", { skip: !process.env.PHOTO_PICKER_TEST, timeout: 60_000 }, async () => {
  assert.deepEqual(await android('told.map { it.split("x").map(String::toInt).let { (width, height) -> shrink(width, height) } }', ...asked), told);
});

// EXIF says which side of the upright picture the stored first row and the stored first column are. Stored, the corners are A B above and C D below.
// Here is what the upright one has at the top left, the top right, the bottom left and the bottom right.
const corners = {
  1: "ABCD", // top, left
  2: "BADC", // top, right
  3: "DCBA", // bottom, right
  4: "CDAB", // bottom, left
  5: "ACBD", // left, top
  6: "CADB", // right, top
  7: "DBCA", // right, bottom
  8: "BDAC", // left, bottom
  0: "ABCD", 9: "ABCD", [-1]: "ABCD",
};

it("come out upright on Android 7 and 8 from each of the eight EXIF orientations", { skip: !process.env.PHOTO_PICKER_TEST, timeout: 60_000 }, async () => {
  const asked = Object.keys(corners), values = await android("told.map { upright(it.toInt())?.toList() }", ...asked) as (number[] | null)[], width = 3, height = 2;
  const made = asked.map((orientation, index) => {
    const turn = values[index];
    if (!turn) return [orientation, "ABCD", width, height, "as it was"];
    assert.deepEqual([turn.length, turn.slice(6)], [9, [0, 0, 1]]);
    const [a, b, c, d, e, f] = turn as [number, number, number, number, number, number], to = (x: number, y: number) => [a * x + b * y + c, d * x + e * y + f] as const;
    // As `createBitmap` does it: what the whole picture covers then begins at 0,0.
    const all = [to(0, 0), to(width, 0), to(0, height), to(width, height)], xs = all.map(([x]) => x), ys = all.map(([, y]) => y), left = Math.min(...xs), top = Math.min(...ys), wide = Math.max(...xs) - left, high = Math.max(...ys) - top;
    // By the middle of the pixel in each corner.
    const now = new Map<string, unknown>([["A", 0, 0], ["B", width - 1, 0], ["C", 0, height - 1], ["D", width - 1, height - 1]].map(([name, x, y]) => { const [atX, atY] = to(Number(x) + 0.5, Number(y) + 0.5); return [`${atX - left - 0.5},${atY - top - 0.5}`, name] as const; }));
    return [orientation, [[0, 0], [wide - 1, 0], [0, high - 1], [wide - 1, high - 1]].map(place => now.get(place.join(",")) ?? "?").join(""), wide, high, "turned"];
  });
  assert.deepEqual(made, Object.entries(corners).map(([orientation, those]) => [orientation, those, ...["5", "6", "7", "8"].includes(orientation) ? [height, width] : [width, height], those === "ABCD" ? "as it was" : "turned"]));
});

it("are turned on Android 7 and 8 by that rule alone", async () => {
  const module = await readFile(join(kotlin, "PhotoPickerModule.kt"), "utf8"), old = /private fun drawOld[^]*?\n  \}\n/.exec(module)![0];
  assert.match(old, /= upright\(.*TAG_ORIENTATION, 1\)\) \?: return picture\n/);
  assert.match(old, /return Bitmap\.createBitmap\(picture, 0, 0, picture\.width, picture\.height, Matrix\(\)\.apply \{ setValues\(turn\) \}, true\)/);
  assert.doesNotMatch(old, /\bwhen\b|setRotate/);
});
