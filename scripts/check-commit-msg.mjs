import { execFileSync } from "node:child_process";

const base = process.argv[2] ?? "origin/main";
const messages = execFileSync("git", ["log", "--no-merges", "--format=%B%x00", base + "..HEAD"], { encoding: "utf8" });
for (const message of messages.split("\0").map(text => text.trim()).filter(Boolean)) {
  const title = message.split("\n")[0];
  if (title.length >= 72 || !/^Signed-off-by: .+ <[^<>]+>$/mi.test(message)) {
    console.error("Use a title under 72 characters and sign off with git commit -s.", title);
    process.exitCode = 1;
  }
}
