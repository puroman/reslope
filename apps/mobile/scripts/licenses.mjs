// Makes the list behind the page "Licenses" from what is in the app, one for each system.
//   bun run licenses           after a change of packages. Works anywhere.
//   bun run licenses --native  after a change of packages with native code: `licenses/native.json` first, from the native
//                              projects that `build:ios` and `build:android` leave behind. Needs a Mac.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const app = dirname(dirname(fileURLToPath(import.meta.url))), repository = join(app, "../..");
const systems = { ios: "apple", android: "android" };
const read = path => readFileSync(path, "utf8");
const json = path => JSON.parse(read(path));
const kept = name => read(join(app, "licenses", `${name}.txt`));
export const listOf = system => join(app, "src/licenses", `${system}.json`);
const nativeList = join(app, "licenses/native.json");
/** Builds both release bundles with what this script reads. The flags change nothing in the bundles. */
export const bundle = output => ["run", "bundle", "--source-maps", "--dump-assetmap", "--output-dir", output];

/** Packages whose text is not in the package, and not in another one from the same repository either. */
const packages = {
  // Its icons are Google's. The package names both, and has the text of neither.
  "@expo/material-symbols": { license: "MIT, Apache-2.0", texts: ["expo", "apache-2.0"] },
  "standard-navigation": { license: "MIT", texts: ["standard-navigation"] },
};

/** Libraries that are no packages, by the name of their text in `licenses/`. Whatever else declares Apache-2.0 needs no line here. */
const libraries = {
  ReachabilitySwift: "MIT", Bolts: "BSD-3-Clause", Boost: "BSL-1.0", Brotli: "MIT", "double-conversion": "BSD-3-Clause", fast_float: "MIT", fmt: "MIT", Folly: "Apache-2.0, MIT", Fresco: "MIT", giflib: "MIT", glog: "BSD-3-Clause", Hermes: "MIT",
  Infer: "MIT", "libc++": "Apache-2.0 WITH LLVM-exception", "libjpeg-turbo": "IJG, BSD-3-Clause, Zlib", libwebp: "BSD-3-Clause", "Public Suffix List": "MPL-2.0", SocketRocket: "BSD-3-Clause", Zstandard: "BSD-3-Clause",
};
/** What a Maven group or a pod is called, by how it begins. `package:` is a part of that package, by the same people and under its license. */
const names = {
  androidx: "AndroidX", "org.jetbrains.kotlin": "Kotlin", "org.jetbrains": "JetBrains annotations", "com.squareup.okhttp3": "OkHttp", "com.squareup.okio": "Okio", "com.squareup.zstd": "zstd-kmp",
  "com.google.android.material": "Material Components for Android", "com.google.code.gson": "Gson", "com.google.guava": "Guava", "com.google.errorprone": "Error Prone annotations", "com.google.code.findbugs": "JSR 305 annotations",
  "com.facebook.fresco": "Fresco", "com.facebook.soloader": "SoLoader", "com.facebook.fbjni": "fbjni", "com.facebook.infer": "Infer", "com.parse.bolts": "Bolts", "org.brotli": "Brotli", "org.jspecify": "JSpecify",
  "com.facebook.react": "package:react-native", "com.facebook.yoga": "package:react-native", "com.facebook.hermes": "Hermes", "io.github.expo": "package:expo",
  "hermes-engine": "Hermes", DoubleConversion: "double-conversion", "RCT-Folly": "Folly", boost: "Boost", folly: "Folly",
};
/** Built into the library files of others, so no list has them. Found by looking into those files. */
const inside = { Fresco: ["giflib", "libjpeg-turbo", "libwebp"], OkHttp: ["Public Suffix List"], "zstd-kmp": ["Zstandard"], "package:react-native": ["libc++"] };
/** The app itself, and where the look of its controls and the words for its emoji come from. See NOTICE. */
const own = { Reslope: "LICENSE", "expo-blur-drawer": "apps/mobile/modules/blur-drawer/LICENSE", "T3 Code": "licenses/t3code.txt", "coss ui": "licenses/coss-ui.txt", "emoji-picker-react": "licenses/emoji-picker-react.txt" };

/** The licenses and notices in the folder of a package: its own at the top, and below those of code that it has taken in. */
function textsIn(folder) {
  const files = readdirSync(folder, { recursive: true }).filter(file => !/(^|\/)node_modules\//.test(file) && /^(licen[sc]e|notice|copying)(\.(md|txt))?$/i.test(basename(file)));
  const texts = test => files.filter(test).sort().map(file => read(join(folder, file)));
  return { license: texts(file => /^(licen|copying)/i.test(file)), rest: texts(file => !/^(licen|copying)/i.test(file)) };
}

const autolinking = (...options) => JSON.parse(execFileSync("bunx", ["expo-modules-autolinking", ...options, "--json"], { cwd: app, encoding: "utf8", maxBuffer: 2 ** 26 }));
/** Without the app's own, in `modules/`. */
const modulesOf = system => autolinking("resolve", "-p", systems[system]).modules.filter(({ packageName }) => !existsSync(join(app, "modules", packageName)));
/** The packages with native code that the builds of a system take in, with the folder of each. */
const nativePackages = system => {
  const others = Object.values(autolinking("react-native-config", "-p", system).dependencies).map(({ root }) => root);
  const folders = [...modulesOf(system).map(({ packageName }) => join(repository, "node_modules", packageName)), ...others, join(repository, "node_modules/react-native")];
  return new Map(folders.map(folder => [json(join(folder, "package.json")).name, folder]));
};
const allNative = () => Object.fromEntries(Object.keys(systems).map(system => [system, nativePackages(system)]));
/** The native lists count for these versions only. */
const versions = packages => Object.fromEntries([...new Map(Object.values(packages).flatMap(each => [...each]))]
  .map(([name, folder]) => [name, json(join(folder, "package.json")).version]).sort(([a], [b]) => a < b ? -1 : 1));

/** The folder of every package with code or a picture in a release bundle, and its files with code. */
function bundled(output, system) {
  const folder = join(output, "_expo/static/js", system);
  const sources = readdirSync(folder).filter(file => file.endsWith(".map")).flatMap(file => json(join(folder, file)).sources);
  if (!sources.length) throw new Error(`${system}: no source map in ${folder}`);
  const pictures = new Set(json(join(output, "metadata.json")).fileMetadata[system].assets.map(({ path }) => basename(path)));
  const assets = Object.values(json(join(output, "assetmap.json"))).filter(({ fileHashes }) => fileHashes.some(hash => pictures.has(hash)));
  const found = new Map();
  for (const path of [...sources.map(source => join(repository, source)), ...assets.map(asset => asset.fileSystemLocation + "/")]) {
    const [, at] = path.match(/^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//) ?? [];
    if (at) found.set(at, [...(found.get(at) ?? []), ...(!path.endsWith("/") && existsSync(path) ? [path] : [])]);
  }
  return found;
}

/** Notices in the code itself that name somebody whom the texts of the package do not name. */
export function noticesIn(code, texts) {
  const comments = code.flatMap(text => text.match(/\/\*[\s\S]*?\*\/|(?:^[ \t]*\/\/.*\n?)+/gm) ?? []).map(comment => comment.replace(/^[ \t]*(\/\*+|\*+\/|\*|\/\/) ?|\*\/$/gm, "")
    // A line only for a tool, such as "@flow strict", is no part of the notice.
    .replace(/^@((no)?flow\b.*|format|generated|license|preserve)[ \t]*$/gm, "").trim());
  const found = [];
  // The longest first, as it may have the whole license.
  for (const comment of [...new Set(comments)].sort((a, b) => b.length - a.length || (a < b ? -1 : 1))) {
    const holders = comment.split("\n").filter(line => /copyright|©|\d{4}\W+MIT licen/i.test(line)).flatMap(line => line.match(/\p{Lu}\p{L}{2,}/gu) ?? []);
    const known = [...texts, ...found].join("\n");
    if (holders.some(word => !/^(Copyright|Portions|Original|Modified|All|Rights|Reserved|Inc|The|MIT|License)$/i.test(word) && !known.includes(word))) found.push(comment);
  }
  return found;
}

/** A line that was only broken to fit 80 letters goes on, so the phone breaks it where its own screen ends. */
export function unwrap(text) {
  const lines = text.replace(/\r/g, "").split("\n").map(line => line.trim());
  return lines.reduce((all, line, index) => {
    const before = lines[index - 1] ?? "", goesOn = before.length > 54 && !/(={3}|reserved\.)$/i.test(before) && line && !/^([-*•=]|\(?([a-zA-Z]|[ivx\d]{1,4})[.)] |Copyright |https?:)/.test(line);
    return all + (goesOn ? " " : "\n") + line;
  }, "").replace(/\n{3,}/g, "\n\n").trim();
}

/** The list for each system: the parts by name, and every text once. Throws if a part has no text. */
export function licenses(output) {
  const native = json(nativeList), linked = allNative(), now = versions(linked);
  const changed = Object.keys({ ...now, ...native.madeFor }).filter(name => now[name] !== native.madeFor[name]);
  if (changed.length) throw new Error(`Other native packages than in licenses/native.json: ${changed.join(", ")}. Make both native builds, then \`bun run licenses --native\`.`);
  const root = join(repository, "node_modules"), from = folder => json(join(folder, "package.json")).repository?.url;
  return Object.fromEntries(Object.keys(systems).map(system => {
    const parts = new Map();
    const add = (name, license, texts) => {
      if (!license || !texts.length || !texts.every(text => text?.trim())) throw new Error(`${system}: ${name} has no license or no text. Add it to scripts/licenses.mjs.`);
      const part = parts.get(name) ?? parts.set(name, { license, texts: new Set() }).get(name);
      for (const text of texts) part.texts.add(unwrap(text));
    };
    for (const [name, file] of Object.entries(own)) add(name, "MIT", [read(join(repository, file))]);
    const code = bundled(output, system);
    for (const folder of [...new Set([...code.keys(), ...linked[system].values()])].sort()) {
      const { name } = json(join(folder, "package.json"));
      const { license, rest } = textsIn(folder), known = packages[name], same = ["react-native", "expo"].map(each => join(root, each)).find(each => from(each) === from(folder));
      const texts = license.length ? license : known ? known.texts.map(kept) : same ? textsIn(same).license : [];
      if (!texts.length) throw new Error(`${name} has no license text. Add it to scripts/licenses.mjs.`);
      add(name, known?.license ?? json(join(folder, "package.json")).license, [...texts, ...rest, ...noticesIn((code.get(folder) ?? []).map(read), [...texts, ...rest])]);
    }
    for (const { name, license, texts } of native[system]) add(name, license, texts.map(kept));
    const key = ([name]) => name.replace(/^@/, "").toLowerCase(), sorted = [...parts].sort((a, b) => key(a) < key(b) ? -1 : 1);
    const texts = [...new Set(sorted.flatMap(([, part]) => [...part.texts]))];
    return [system, { parts: sorted.map(([name, part]) => ({ name, license: part.license, texts: [...part.texts].map(text => texts.indexOf(text)) })), texts }];
  }));
}

/** What the native builds add to the packages, from the lists that Gradle and CocoaPods have. */
function nativeParts() {
  const cache = join(homedir(), ".gradle/caches/modules-2/files-2.1"), modules = modulesOf("android");
  const local = new Set(modules.flatMap(({ projects }) => projects).flatMap(({ publication: at }) => at ? [`${at.groupId}:${at.artifactId}`] : []));
  const nameOf = id => names[Object.keys(names).sort((a, b) => b.length - a.length).find(start => id.startsWith(start))];
  const filesOf = (group, artifact, version) => { const folder = join(cache, group, artifact, version); return existsSync(folder) ? readdirSync(folder, { recursive: true }).map(file => join(folder, file)) : []; };
  /** The license is in the description of an artifact, or in that of its parent. */
  const isApache = (...id) => {
    const pom = filesOf(...id).find(file => file.endsWith(".pom")), text = pom ? read(pom) : "";
    const declared = text.match(/<licenses>[\s\S]*?<\/licenses>/)?.[0], parent = text.match(/<parent>[\s\S]*?<\/parent>/)?.[0];
    if (declared || !parent) return /apache/i.test(declared);
    return isApache(...["groupId", "artifactId", "version"].map(tag => parent.match(new RegExp(`<${tag}>([^<]*)`))[1]));
  };
  const collect = () => {
    const found = new Map();
    const add = (name, license, texts) => {
      if (!name.startsWith("package:")) found.set(name, { name, license, texts: [...new Set([...(found.get(name)?.texts ?? []), ...texts])] });
      for (const part of inside[name] ?? []) add(part, libraries[part], [part]);
    };
    return { found, add };
  };

  const android = collect(), tree = execFileSync("./gradlew", ["-q", ":app:dependencies", "--configuration", "releaseRuntimeClasspath"], { cwd: join(app, "android"), encoding: "utf8", maxBuffer: 2 ** 26 });
  if (tree.includes("FAILED")) throw new Error("Gradle did not find every library. Make the Android build first.");
  for (const line of tree.split("\n")) {
    const [, id, other] = line.match(/--- ([\w.-]+:[\w.-]+(?::\S+)?)(?: -> (\S+))?/) ?? [];
    // "(c)" only sets a version.
    if (!id || line.includes("(c)")) continue;
    const [group, artifact, version] = (other?.includes(":") ? other : [...id.split(":").slice(0, 2), other ?? id.split(":")[2]].join(":")).split(":");
    if (local.has(`${group}:${artifact}`)) continue;
    const name = nameOf(group) ?? group;
    if (name.startsWith("package:")) { android.add(name); continue; }
    if (!libraries[name] && !isApache(group, artifact, version)) throw new Error(`${group}:${artifact} is not under Apache-2.0. Add its name and its text to scripts/licenses.mjs.`);
    android.add(name, libraries[name] ?? "Apache-2.0", [libraries[name] ? name : "apache-2.0"]);
    // Apache asks for the notices of a library in every copy.
    for (const file of filesOf(group, artifact, version).filter(each => /\.(jar|aar)$/.test(each) && !each.includes("-sources"))) {
      const entries = execFileSync("unzip", ["-Z1", file], { encoding: "utf8", maxBuffer: 2 ** 26 }).split("\n").filter(entry => /(^|\/)NOTICE(\.txt)?$/.test(entry));
      if (!entries.length) continue;
      const notice = `${artifact}-notice`;
      writeFileSync(join(app, "licenses", `${notice}.txt`), entries.map(entry => execFileSync("unzip", ["-p", file, entry], { encoding: "utf8" })).join("\n"));
      android.add(name, libraries[name] ?? "Apache-2.0", [notice]);
    }
  }
  for (const folder of readdirSync(join(repository, "node_modules/react-native/ReactAndroid/src/main/jni/third-party"))) { const name = nameOf(folder) ?? folder; android.add(name, libraries[name], [name]); }

  // A pod comes from a package, from React Native's own libraries, or from elsewhere.
  const ios = collect(), lock = read(join(app, "ios/Podfile.lock")), part = title => lock.match(new RegExp(`^${title}:\\n([\\s\\S]*?)\\n\\n`, "m"))?.[1] ?? "";
  const pods = [...part("PODS").matchAll(/^ {2}- "?([^\s/"]+)/gm)].map(([, pod]) => pod);
  const places = Object.fromEntries([...part("EXTERNAL SOURCES").matchAll(/^ {2}"?([^\s"]+?)"?:\n {4}:\w+: "?([^"\n]+)/gm)].map(([, pod, place]) => [pod, place]));
  for (const pod of new Set(pods)) {
    const name = nameOf(pod) ?? pod;
    if (libraries[name]) ios.add(name, libraries[name], [name]);
    else if (!/node_modules\/|^\.\.\/modules\/|^build\/(generated|rncore-facades)\//.test(places[pod] ?? "")) throw new Error(`The pod ${pod} is not known. Add its name and its text to scripts/licenses.mjs.`);
  }
  const sorted = ({ found }) => [...found.values()].sort((a, b) => a.name < b.name ? -1 : 1);
  return { madeFor: versions(allNative()), ios: sorted(ios), android: sorted(android) };
}

if (import.meta.main) {
  if (process.argv.includes("--native")) writeFileSync(nativeList, JSON.stringify(nativeParts(), null, 2) + "\n");
  const output = mkdtempSync(join(tmpdir(), "reslope-licenses-"));
  try {
    execFileSync("bun", bundle(output), { cwd: app, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, NODE_ENV: "production", CI: "1" } });
    for (const [system, list] of Object.entries(licenses(output))) {
      writeFileSync(listOf(system), JSON.stringify(list, null, 1) + "\n");
      console.log(`${system}: ${list.parts.length} parts, ${list.texts.length} texts`);
    }
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
}
