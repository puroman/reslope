/** `reslope shortcuts`: what a launcher keeps for one account, and what it opens now. With the everyday sign-in. */
import { reads } from "./arguments.js";
import type { Session } from "./cli.js";
import { oneLine, t } from "./i18n.js";
import { CliError, EXIT } from "./outcome.js";

export function shortcuts({ program, client, emit, io, next }: Session) {
  async function open() {
    const c = client();
    if ((await c.features()).includes("artifact-launch")) return c;
    throw new CliError(t("{base} has no personal shortcuts: its version is too old.", { base: c.baseUrl }), EXIT.failed, { code: "not_supported" });
  }
  const group = program.command("shortcuts").description(t("Personal shortcuts that open an artifact at its current version, for one account"));
  reads(group.command("prepare")).description(t("Get the artifact ID and the account value to keep in a shortcut. Neither grants access"))
    .argument("<slug>")
    .action(async (slug: string) => {
      const c = await open();
      emit(await c.prepareShortcut(slug), ({ id, account }) => {
        io.out(oneLine(c.absolute(`/launch/${encodeURIComponent(id)}/${encodeURIComponent(account)}`)));
        io.err(oneLine(t("What it opens now: {command}", { command: next("shortcuts resolve", id, account) })));
      });
    });
  reads(group.command("resolve")).description(t("Show what a shortcut opens now, after checking your access again"))
    .argument("<id>", t("artifact ID from shortcuts prepare")).argument("<account>", t("account value from shortcuts prepare"))
    .action(async (id: string, account: string) => {
      const c = await open();
      emit(await c.resolveShortcut(id, account), ({ slug, versionId, title }) =>
        io.out([title ?? slug, c.absolute("/s/" + encodeURIComponent(slug)), versionId].map(oneLine).join("\t")));
    });
}
