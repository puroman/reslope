import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { AGENT_LINK, AGENTS, CLOUD, doc, folder, HOST, MODES, REPOSITORY, type Mode } from "./content";
import { AppWindow, Choices, CopyPill, LabelWord, LivePhone, Panel, PillLink, Scene, Shot, Terminal } from "./kit";

type Blocked = (text: string) => void;

function Brand() {
  return <><img src="icon.svg" alt="" width={24} height={24} />Reslope</>;
}

function Hero({ onBlocked }: { onBlocked: Blocked }) {
  const [{ index, turn }, setShown] = useState({ index: 0, turn: 0 }), mode = MODES[index];
  const show = (next: number) => setShown({ index: next, turn: turn + 1 });
  return <section className="mkt-wrap hero" aria-label="Overview">
    <div className="hero-words">
      {/* Always two lines, at every width and with every word: the type gets smaller before a line breaks. */}
      <h1 className="mkt-hero mkt-lines"><span>Finally, a sweet home</span> <span>for all your <LabelWord key={mode.word} ground={mode.ground} onClick={() => show((index + 1) % MODES.length)} title="Show another">{mode.word}</LabelWord></span></h1>
      <p className="mkt-lead mkt-quiet">Agents make pages, charts and small tools all day. Reslope gives them a home: one link you can share, comment on and revise with any agent.</p>
      <div className="actions">
        <CopyPill text={AGENT_LINK} onBlocked={onBlocked}>Copy agent link</CopyPill>
        <PillLink look="glass" href="#start">Self-host</PillLink>
      </div>
      <p className="mkt-quiet">Paste <a href={AGENT_LINK}>reslope.dev/llms.txt</a> into your agent · Free and open source · Alpha</p>
    </div>
    <Scene id="demo" name={mode.scene} horizon="60%" first className="card stage"><AppWindow screen={mode.screen} to={mode.to} turn={turn} /></Scene>
    <div className="hero-choices"><Choices label="Show in the app" value={mode.word} options={MODES.map(({ word, label }: Mode) => ({ value: word, label }))} onChange={word => show(MODES.findIndex(each => each.word === word))} /></div>
  </section>;
}

function Features({ onBlocked }: { onBlocked: Blocked }) {
  const [agent, setAgent] = useState<keyof typeof AGENTS>("mcp");
  return <section id="features" className="mkt-wrap section" aria-labelledby="features-title">
    <h2 id="features-title" className="mkt-title features-title">How it works</h2>
    <div className="mkt-panels">
      <Panel ground="sky" span={7} height={420} title="Talk on the page itself" text={<>Leave a comment on any page, slide or chart. A teammate or another agent reads it and saves the next version at the same link. Mark the one that counts as <a href={doc("docs/OFFICIAL-VERSIONS.md")}>official</a>.</>}>
        <Shot className="art" name="reader" alt="An artifact open in Reslope" width="min(860px, 150cqi)" style={{ left: "0", top: "0" }} />
        <Shot className="art" name="comments" alt="A discussion between two people about the page" width="min(330px, 70cqi)" style={{ right: "0", top: "48px" }} />
      </Panel>
      <Panel id="agents" ground="night" span={5} height={420} title="Hand your agent the link" text={<>Claude, Codex or any other agent connects to your server over <a href={doc("docs/MCP.md")}>MCP</a>, the <a href={folder("cli")}>command line</a> or <a href={doc("docs/API.md")}>HTTP</a>. It signs in once, on a page that says what it may do.</>}>
        <div className="agent">
          <Choices label="How the agent connects" value={agent} options={Object.entries(AGENTS).map(([value, each]) => ({ value: value as keyof typeof AGENTS, label: each.label }))} onChange={setAgent} />
          <Terminal label="Command for the agent" copy={AGENTS[agent].command} onBlocked={onBlocked}><s>$ </s>{AGENTS[agent].command}</Terminal>
          <Shot className="allow" name="allow" alt="The page that asks to allow Claude Code to use your artifacts" width="min(100%, 560px)" />
        </div>
      </Panel>
      <Panel ground="meadow" span={4} height={340} title="Pages that stay up to date" text={<>Fresh numbers from GitHub, Stripe or any HTTPS address, <a href={doc("docs/LIVE-ARTIFACTS.md")}>on a schedule</a>. Keys stay encrypted on your server.</>}>
        <Shot className="art" name="live" alt="The live data of a page: its sources, keys and last run" width="min(100%, 440px)" style={{ left: "0", top: "0" }} />
      </Panel>
      <Panel ground="plum" span={4} height={340} title="Share it like a link" text="With one person, the team or everyone. Let them look, comment or edit.">
        <Shot className="art" name="share" alt="Sharing an artifact with three people" width="min(100%, 480px)" style={{ left: "0", top: "0" }} />
      </Panel>
      <Panel ground="sun" span={4} height={340} title="Never start from nothing" text={<>Slide decks, reports, trackers and small apps to start from. Forms, votes and notes are <a href={doc("docs/ARTIFACT-DATA.md")}>saved in Reslope</a>, with no database to set up.</>}>
        <Shot className="art" name="templates" alt="The templates in Reslope" width="min(820px, 200cqi)" style={{ left: "0", top: "0" }} />
      </Panel>
      <Panel ground="clay" span={7} height={420} title="Find the one from last week" text="Search reads every page, PDF and slide deck. Your agents search the same index.">
        <Shot className="art" name="search" alt="Search results in Reslope" width="min(860px, 170cqi)" style={{ left: "0", top: "0" }} />
      </Panel>
      <Scene name="dawn" horizon="80%" className="mkt-panel phones">
        <div className="mkt-panel-words"><h3 className="mkt-card-title">Web, desktop and phone</h3><p>The same library in the browser and on <a href={folder("apps/desktop")}>Mac and Linux</a>. <a href={folder("apps/mobile")}>iPhone and Android</a> are in preview, and keep a copy to read offline.</p></div>
        <div className="phones-pair"><LivePhone platform="ios" /><LivePhone platform="android" /></div>
      </Scene>
    </div>
  </section>;
}

function Start({ onBlocked }: { onBlocked: Blocked }) {
  return <section id="start" className="mkt-wrap start" aria-labelledby="start-title">
    <div>
      <h2 id="start-title" className="mkt-title">Self-host on your server or <a className="plain-link" href={CLOUD}>in the cloud</a></h2>
      <p className="mkt-lead mkt-quiet">One command starts PostgreSQL, the API, the web app and Caddy on Linux. Open port 4300 and drop in your first HTML file. Or join the waitlist, and we will run it for you.</p>
      <p className="mkt-quiet"><b>Keep the trial local.</b> It allows anonymous uploads so you can test right away. Before going online, set <code>RESLOPE_PUBLIC_URL</code>, turn on HTTPS and connect OpenID Connect (OIDC) for sign-in.</p>
      <PillLink look="glass" href={CLOUD}>Join the Cloud waitlist <ArrowRight size={16} /></PillLink>
      <p className="links mkt-quiet"><a href={doc("SELFHOST.md")}>Single-server guide</a><a href={doc("DEPLOY.md")}>Production setup</a><a href="traffic.html" download="traffic.html">Sample report</a></p>
    </div>
    <Terminal label="Self-hosting commands" copy={HOST} onBlocked={onBlocked}>{HOST.split("\n").map((line, at): ReactNode => {
      const [word, ...rest] = line.split(" ");
      return <span key={line}>{at > 0 && "\n"}<b>{word}</b> {rest.join(" ")}</span>;
    })}</Terminal>
  </section>;
}

function End({ onBlocked }: { onBlocked: Blocked }) {
  return <div className="mkt-wrap section">
    <Scene name="dusk" dark="night" horizon="60%" className="card end">
      <h2 className="mkt-hero">Free and open source</h2>
      <p className="mkt-lead">MIT licensed. Your files, comments and history stay on a server you control, and you can export everything as a ZIP.</p>
      <div className="actions">
        <CopyPill text={AGENT_LINK} onBlocked={onBlocked}>Copy agent link</CopyPill>
        <PillLink look="glass" href={CLOUD}>Join the Cloud waitlist</PillLink>
      </div>
    </Scene>
  </div>;
}

/** When the browser keeps the clipboard closed, the text to copy by hand. */
function CopyByHand({ text, onClose }: { text: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null), field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { dialog.current?.showModal(); field.current?.select(); }, []);
  return <dialog ref={dialog} className="copy-by-hand" aria-labelledby="copy-title" onClose={onClose}>
    <h2 id="copy-title" className="mkt-card-title">Copy it yourself</h2>
    <p className="mkt-quiet">The browser did not allow it. Press Ctrl+C or Cmd+C.</p>
    <textarea ref={field} readOnly value={text} rows={text.split("\n").length} aria-label="Text to copy" />
    <form method="dialog"><button className="mkt-pill" data-size="small">Done</button></form>
  </dialog>;
}

export function Home() {
  const [blocked, setBlocked] = useState<string>();
  return <div className="mkt" id="home">
    <a className="skip" href="#main">Skip to content</a>
    <header className="bar"><nav className="mkt-wrap" aria-label="Site">
      <a className="brand" href="#home"><Brand /></a>
      <a className="wide" href="#features">How it works</a>
      <a className="wide" href="#agents">Agents</a>
      <a className="wide" href={CLOUD}>Cloud</a>
      <a className="wide" href={REPOSITORY}>GitHub</a>
      <PillLink size="small" href="#start">Self-host</PillLink>
    </nav></header>
    <main id="main">
      <Hero onBlocked={setBlocked} />
      <Features onBlocked={setBlocked} />
      <Start onBlocked={setBlocked} />
      <End onBlocked={setBlocked} />
    </main>
    <footer className="mkt-wrap foot mkt-quiet">
      <span><img src="icon.svg" alt="" width={20} height={20} />© 2026 Reslope · Alpha · MIT License</span>
      <nav aria-label="More">
        <a href={REPOSITORY}>GitHub</a>
        <a href={doc("CHANGELOG.md")}>Changelog</a>
        <a href={doc("docs/MCP.md")}>MCP</a>
        <a href={folder("cli")}>CLI</a>
        <a href={doc("SELFHOST.md")}>Self-host</a>
        <a href={doc("docs/RBAC.md")}>Permissions</a>
        <a href={doc("SECURITY.md")}>Security</a>
        <a href="licenses.txt">Licenses</a>
        <a href={AGENT_LINK}>llms.txt</a>
      </nav>
    </footer>
    {blocked && <CopyByHand text={blocked} onClose={() => setBlocked(undefined)} />}
  </div>;
}

/** The page of the waitlist. Its server puts the form or its answer where `signup` stands. */
export function Cloud({ signup }: { signup: string }) {
  return <div className="mkt"><Scene name="dawn" horizon="40%" first className="cloud">
    <main className="mkt-ground cloud-card" data-ground="paper">
      <a className="brand" href="https://reslope.dev/"><Brand /></a>
      <h1 className="mkt-title">We’ll run <LabelWord ground="plum">the server</LabelWord></h1>
      <p className="mkt-lead mkt-quiet">Reslope Cloud is coming soon. Share pages, slides and apps with your team, and leave setup, certificates, backups and updates to us.</p>
      <div dangerouslySetInnerHTML={{ __html: signup }} />
      <p className="mkt-quiet">Want it today? <a href={doc("SELFHOST.md")}>Self-host it for free</a></p>
    </main>
  </Scene></div>;
}
