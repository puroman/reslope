/** Pages put together from fragments in a fixed random order, broken more often than not. */
const PIECES = ["<p>", "</p>", "<b>", "</b>", "<i>", "</i>", "<a href=x>", "</a>", "<div>", "</div>", "<table>", "</table>", "<tr>", "<td>", "</td>",
  "<ul>", "<li>", "</ul>", "<pre>\n", "<pre>\n&lt;", "</pre>", "<h2>", "</h2>", "<button>", "</button>", "<br>", "<!-- c -->", "<!-->", "<span/>",
  "<svg><text>", "</svg>", "<select><option>", "</select>", "<noscript><p>", "</noscript>", "<style>p{}</style>", "<script>/*</p>*/</script>",
  "<template><p>", "</template>", "</body>", "</body>\n</html>\n",
  "one#", "two#", " three# ", "日本語#", "a &amp; b#", "&nbsp;#", "&lt#", "x < y#", "\r\n", "&copy 1#", "😀#"];

/** Every text in them is different, so two equal texts are the same text. */
export function* untidyPages(count: number): Generator<string> {
  let seed = 7;
  const next = (limit: number) => (seed = seed * 48271 % 2147483647) % limit;
  for (let page = 0; page < count; page++) {
    const start = next(2) ? "<!doctype html><html><head></head><body>" : "<body>";
    yield start + Array.from({ length: 4 + next(22) }, () => PIECES[next(PIECES.length)]).join("").replace(/#/g, (_all, at) => String(at));
  }
}
