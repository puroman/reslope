/** `reslope help --json`: every command as data, read from the program itself. */
import type { Argument, Command, Option } from "commander";
import { changes, reads } from "./arguments.js";
import type { Session } from "./cli.js";
import { t } from "./i18n.js";
import { CliError, EXIT } from "./outcome.js";
import { powerFor, powerWhen, wordFor } from "./powers.js";
import { wordsOf } from "./read-link.js";

const argumentView = (argument: Argument) => ({
  name: argument.name(), required: argument.required, several: argument.variadic || undefined, choices: argument.argChoices, default: argument.defaultValue, description: argument.description || undefined,
});
/** `value` is the placeholder, in square brackets if the option also works without one. */
const optionView = ({ flags, long, short, mandatory, variadic, argChoices, defaultValue, description }: Option) => ({
  name: long ?? short, short: long && short, value: /[<[].+$/.exec(flags)?.[0], required: mandatory, several: variadic || undefined, choices: argChoices, default: defaultValue, description,
});
const optionsOf = (command: Command) => command.options.filter(option => !option.hidden).map(optionView);
function commandView(command: Command) {
  const words = wordsOf(command), need = powerFor(words);
  return {
    command: words, description: command.description(), arguments: command.registeredArguments.map(argumentView), options: optionsOf(command),
    changes: changes(command), asks: command.options.some(option => option.long === "--yes"), power: need ? wordFor(need) : null, powerWhen: powerWhen(words),
  };
}
/** The commands below this one that help shows. A group runs nothing itself, unless it takes arguments, as access does. */
function* within(command: Command): Generator<Command> {
  const children = command.createHelp().visibleCommands(command).filter(child => command.commands.includes(child));
  if (command.parent && (!children.length || command.registeredArguments.length)) yield command;
  for (const child of children) yield* within(child);
}

export function helping({ program, json, emit }: Session) {
  reads(program.command("help")).description(t("Show how to use a command. With --json, every command with its arguments and options as data"))
    .argument("[command...]", t("a command or a group, such as comments add (default: all)"))
    .addHelpText("after", t("In the JSON, choices and default are there where a command has them as a fixed list or value; otherwise its description names them. changes is false if a command changes nothing on the server and nothing that is kept here; it may save the file that you ask for. asks is true if it can stop for a confirmation, which --yes gives. power is the word for reslope login --allow. powerWhen names a power required only for a particular option value. exitCodes says how a command can end."))
    .action((words: string[]) => {
      const command = words.reduce<Command>((group, word) => {
        const found = group.commands.find(row => row.name() === word);
        if (!found) throw new CliError(t("There is no command {words}", { words: words.join(" ") }), EXIT.usage, { next: "reslope help" });
        return found;
      }, program);
      if (!json()) return command.outputHelp();
      emit({ version: program.version(), options: optionsOf(program), exitCodes: { done: 0, ...EXIT }, commands: [...within(command)].map(commandView) }, () => {});
    });
}
