// Reads the templates of a version and decides how each value in them is escaped. A value may stand in text and in a quoted attribute, and nowhere that it could become code.
import { Tokenizer as LiquidTokenizer, type Token, type TopLevelToken } from "liquidjs";
import { Tokenizer, TokenizerMode, type Token as Html } from "parse5";

type HTMLToken = { getContent(): string };
export type Read = (path: string) => Promise<string | null>;
/** What is wrong with a template, in words for the person or agent that wrote it. */
export class TemplateError extends Error {
  constructor(readonly file: string, readonly line: number | null, message: string) { super(`${file}${line ? `, line ${line}` : ""}: ${message}`); }
}
export interface Prepared { files: Record<string, string>; seo: boolean }

const MAX_FILE = 256 * 1024, MAX_FILES = 50, MAX_ALL = 1024 * 1024;
const TAGS = ["if", "unless", "elsif", "else", "case", "when", "for", "break", "continue", "assign", "render", "raw", "endraw", "comment", "endcomment", "endif", "endunless", "endcase", "endfor", "#"];
/** Attributes that open an address. A value may not choose the scheme of one. */
const ADDRESS = new Set(["href", "src", "action", "formaction", "poster", "cite", "data", "background", "manifest", "ping", "longdesc", "usemap", "xlink:href"]);
const LOADS = new Set(["script", "iframe", "embed", "object", "frame", "base"]);
// The numbers are the states of the HTML standard, as parse5 counts them.
const DOUBLE = 35, SINGLE = 36, UNQUOTED = [34, 37], TAG_NAME = 7, BETWEEN = [31, 33, 38], NAME = 32;

/** An address that could still get its scheme from the next value. */
const loose = (lead: string) => !/[/?#:]/.test(lead);

/** Follows the page as a browser would read it, one piece of the template after the other. */
class Place {
  #in = "";
  #foreign = 0;
  #json = false;
  /** What stands in the value of the attribute before this point, with \0 for a value of the template. */
  #lead = "";
  /** A branch ended inside a tag, so the next text must not grow together with what it wrote. */
  #gap: "" | "space" | "name" = "";
  #reader = new Tokenizer({ sourceCodeLocationInfo: false }, {
    onStartTag: tag => this.#open(tag), onEndTag: tag => this.#close(tag),
    onComment() {}, onDoctype() {}, onEof() {}, onCharacter() {}, onNullCharacter() {}, onWhitespaceCharacter() {},
  });
  #open({ tagName, attrs, selfClosing }: Html.TagToken) {
    if (tagName === "svg" || tagName === "math") this.#foreign += selfClosing ? 0 : 1;
    const mode = tagName === "script" ? TokenizerMode.SCRIPT_DATA : ["style", "xmp", "iframe", "noembed", "noframes"].includes(tagName) ? TokenizerMode.RAWTEXT
      : tagName === "plaintext" ? TokenizerMode.PLAINTEXT : ["title", "textarea"].includes(tagName) && !this.#foreign ? TokenizerMode.RCDATA : null;
    if (mode === null || (this.#foreign && selfClosing)) return;
    this.#reader.state = mode;
    this.#in = tagName;
    this.#json = tagName === "script" && /^application\/(?:ld\+)?json$/i.test(attrs.find(one => one.name === "type")?.value.trim() ?? "");
  }
  #close({ tagName }: Html.TagToken) {
    if (tagName === this.#in) this.#in = "";
    if (tagName === "svg" || tagName === "math") this.#foreign = Math.max(0, this.#foreign - 1);
  }
  get #state() { return this.#reader.state as number; }
  get #attribute() { return this.#state === DOUBLE || this.#state === SINGLE; }
  /** False when the text would change what an earlier branch wrote. */
  text(text: string): boolean {
    if (this.#gap && text) {
      const rest = text.trimStart();
      if (rest.startsWith("=") || (this.#gap === "space" && !/^[\s/>]/.test(text))) return false;
      this.#gap = rest ? "" : "name";
    }
    const inside = this.#attribute, quote = this.#state === SINGLE ? "'" : '"';
    this.#reader.write(text, false);
    if (!this.#attribute) this.#lead = "";
    else if (inside && !text.includes(quote)) this.#lead += text;
    else this.#lead = text.slice(text.lastIndexOf(this.#state === SINGLE ? "'" : '"') + 1);
    return true;
  }
  /** Which filter makes a value safe here, or why no value may stand here. */
  value(): { filter: string } | { refused: string } {
    const state = this.#state, element = this.#in, lead = this.#lead;
    const attribute = this.#attribute ? this.#reader["currentAttr"].name.toLowerCase() : "", tag = (this.#reader["currentToken"] as Html.TagToken | null)?.tagName ?? "";
    this.#reader.write("x", false);
    if (attribute) {
      this.#lead += "\0";
      if (attribute.startsWith("on") || attribute === "style" || attribute === "srcdoc") return { refused: `A value cannot be used in the attribute ${attribute}. Use a class or a data- attribute.` };
      if (!ADDRESS.has(attribute)) return { filter: "__attribute" };
      if (LOADS.has(tag)) return { refused: `A value cannot choose what <${tag}> loads.` };
      if (lead === "") return { filter: "__address" };
      if (/^\s*(?:javascript|data|vbscript)\s*:/i.test(lead)) return { refused: "A link may not run code." };
      if (loose(lead)) return { refused: lead.includes("\0") ? `Two values stand next to each other in ${attribute}. Join them with the filter append.` : `Start the address in ${attribute} with / or with one value.` };
      return { filter: lead === "/" ? "__path" : "__attribute" };
    }
    if (UNQUOTED.includes(state)) return { refused: "Put quotes around the value of the attribute." };
    if (element === "script" && this.#json && state === TokenizerMode.SCRIPT_DATA) return { filter: "__json" };
    if (element === "script") return { refused: "A value cannot be used in a script. Write it to <script type=\"application/json\"> or to a data- attribute, and read it from there." };
    if (element === "style") return { refused: "A value cannot be used in a style." };
    if (state === TokenizerMode.DATA) return { filter: "__text" };
    if (state === TokenizerMode.RCDATA) return { filter: "__attribute" };
    return { refused: state > 70 ? "Write &amp; instead of & in front of a value." : "A value can be used in text and in a quoted attribute, and not here." };
  }
  /** A branch begins or ends here. Inside a tag it is then between two attributes. */
  turn() {
    if (this.#state !== TAG_NAME && this.#state !== NAME) return;
    this.#reader.write(" ", false);
    this.#gap = "space";
  }
  get inTag() { return BETWEEN.includes(this.#state); }
  get key() { return [this.inTag ? "tag" : this.#state, this.#in, this.#json, this.#foreign, this.#attribute ? this.#reader["currentAttr"].name : ""].join(" "); }
  get lead() { return this.#lead; }
  /** Several ways through the template meet here. What follows must be right after each of them. */
  join(leads: string[]) { this.#lead = leads.find(lead => lead && loose(lead)) ?? (leads.includes("") ? "" : leads[0]); }
  get plain() { return this.#state === TokenizerMode.DATA && !this.#in && !this.#foreign; }
}

const named = (args: string) => /^\s*(["'])([^"']+)\1/.exec(args)?.[2] ?? null;
/** `whole` means that the HTML ends outside of every tag. */
interface Scanned { source: string; partials: string[]; seo: boolean; whole: boolean }
/** Returns the template with the filter that each value needs, or refuses it. */
export function scan(file: string, source: string): Scanned {
  const place = new Place(), open: { name: string; key: string; leads: string[]; size: number; at: number }[] = [], partials = new Set<string>(), out: string[] = [];
  let seo = false, skipping = false, tokens: TopLevelToken[];
  const fail = (at: number, message: string): never => { throw new TemplateError(file, source.slice(0, at).split("\n").length, message); };
  try { tokens = new LiquidTokenizer(source).readTopLevelTokens(); } catch (error) { throw new TemplateError(file, null, (error as Error).message.split("\n")[0]); }
  for (const token of tokens) {
    const text = source.slice(token.begin, token.end);
    if (text.startsWith("{%") && "name" in token) {
      const { name, args } = token as Token & { name: string; args: string };
      if (skipping && name !== "endcomment") continue;
      if (!TAGS.includes(name)) fail(token.begin, `{% ${name} %} is not available. Templates have if, unless, case, for, assign, render, raw and comment.`);
      if (name === "comment" || name === "endcomment") { skipping = name === "comment"; continue; }
      if (/^(?:if|unless|case|for|els|when|end[iucf])/.test(name)) place.turn();
      if (name === "for" && place.inTag) fail(token.begin, "{% for %} can be used in text and in the value of an attribute, and not between attributes.");
      if (["if", "unless", "case", "for"].includes(name)) open.push({ name, key: place.key, leads: [place.lead], size: 0, at: out.length });
      const block = open.at(-1);
      if (/^(?:elsif|else|when|end(?:if|unless|case|for))$/.test(name) && block) {
        if (place.key !== block.key) fail(token.begin, `{% ${block.name} %} must open and close the same HTML in each of its parts. Keep whole tags, or whole attributes, inside it.`);
        block.leads.push(place.lead);
        place.join(name.startsWith("end") ? block.leads : [block.leads[0]]);
        if (name.startsWith("end")) {
          open.pop();
          // Counts the turns of a loop and what it writes.
          if (block.name === "for") out[block.at] += `{{ 0 | __turn: ${block.size} }}`;
          const outer = open.at(-1);
          if (outer) outer.size += block.size;
        }
      }
      if (name === "break" || name === "continue") {
        const loop = open.filter(one => one.name === "for").at(-1);
        if (loop?.key !== place.key) fail(token.begin, `{% ${name} %} belongs into a loop, outside of any tag that opens in it.`);
      }
      if (name === "render") {
        const path = named(args) ?? fail(token.begin, "Name the file of render in quotes, such as {% render \"templates/card.html\", post: post %}.");
        if (!place.plain) fail(token.begin, "render can only be used in text, and not inside a tag.");
        partials.add(path);
      }
      out.push(text);
    } else if (skipping) continue;
    else if (text.startsWith("{{") && "contentRange" in token) {
      const [begin, end] = (token as Token & { contentRange: [number, number] }).contentRange, value = source.slice(begin, end), answer = place.value();
      if (!value.trim()) fail(token.begin, "An empty {{ }} says nothing.");
      if ("refused" in answer) return fail(token.begin, answer.refused);
      if (value.trim() === "seo") {
        if (!place.plain) fail(token.begin, "{{ seo }} belongs between <head> and </head>.");
        seo = true;
      }
      out.push(`${source.slice(token.begin, begin)}${value} | ${answer.filter}${source.slice(end, token.end)}`);
    } else {
      // Without the spaces that a dash removes, because they can part two attributes.
      const content = (token as HTMLToken).getContent(), block = open.at(-1);
      if (!place.text(content)) fail(token.begin, "Put a space in front of the next attribute.");
      if (block) block.size += content.length;
      out.push(content);
    }
  }
  if (open.length) fail(source.length, `{% ${open.at(-1)!.name} %} is not closed.`);
  return { source: `{{ 0 | __turn: ${source.length} }}${out.join("")}`, partials: [...partials], seo, whole: place.plain };
}

/** Reads a template with every part that it renders. Nothing outside the version can be named. */
export async function prepare(entry: string, read: Read): Promise<Prepared> {
  const files: Record<string, string> = {}, result: Prepared = { files, seo: false };
  let size = 0;
  const visit = async (file: string, from: readonly string[]) => {
    if (from.includes(file)) throw new TemplateError(from.at(-1)!, null, `${file} renders itself.`);
    if (from.length > 10) throw new TemplateError(file, null, "Templates are nested more than 10 deep.");
    if (Object.hasOwn(files, file)) return;
    const source = await read(file);
    if (source === null) throw new TemplateError(from.at(-1) ?? file, null, `The version has no file ${file}.`);
    size += source.length;
    if (source.length > MAX_FILE || size > MAX_ALL) throw new TemplateError(file, null, "A template may have up to 256 KB, and up to 1 MB with its parts.");
    if (Object.keys(files).length >= MAX_FILES) throw new TemplateError(entry, null, `A template may render up to ${MAX_FILES} files.`);
    const { source: safe, partials, seo, whole } = scan(file, source);
    if (from.length && !whole) throw new TemplateError(file, null, "A file for render must close every tag and comment that it opens.");
    for (const partial of partials) await visit(partial, [...from, file]);
    files[file] = safe;
    result.seo ||= seo;
  };
  await visit(entry, []);
  return result;
}
