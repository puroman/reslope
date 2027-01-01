import { useEffect, useState, useSyncExternalStore } from "react";
import { ScrollView, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "@/i18n";
import { Sheet } from "@/parts/sheet";
import { Comments, type Goal } from "@/screens/comment-list";
import { useComments } from "@/screens/comments";
import { EmojiList } from "@/screens/emoji-list";
import { spaceStep } from "@/theme";
import { team } from "./data";
import { useMarker } from "./marker";

/** The comments over a plain page. */
export function Reader({ state, height, resolved = false, thread, text, sends, about, goal, tap }: { state: string; height?: "half" | "full"; resolved?: boolean; /** The one that is open. */ thread?: string; /** What is written in it or as a new comment, and whether it goes out. */ text?: string; sends?: boolean; /** The words in the artifact that a new comment is about. */ about?: string; /** A notification led to this comment in it. */ goal?: string; tap?: [button: string, item: string] }) {
  const comments = useComments(team, "q3-revenue-review", "v4"), [open, setOpen] = useState(true), [came] = useState<Goal | undefined>(() => thread && goal ? { thread, message: goal, onThere() {}, onGone() {} } : undefined), inSheet = useMarker(state, tap);
  useEffect(() => comments.showResolved(resolved), [comments, resolved]);
  useEffect(() => { if (about) comments.place({ kind: "html", schemaVersion: 1, filePath: "index.html", selector: "p", quote: { exact: about }, viewport: { width: 390, height: 844 } }); }, [comments, about]);
  const { open: list, resolved: old } = useSyncExternalStore(comments.subscribe, comments.now), feed = resolved ? old : list;
  useEffect(() => {
    const stop = !goal && (thread || text) && feed?.subscribe(() => {
      const row = feed.getState().rows.find(each => each.thread.id === thread), { fresh } = comments.now();
      if (!stop || !(thread ? row : fresh?.getState().target)) return;
      stop();
      if (row) comments.choose(feed, row);
      if (!text) return;
      const composer = (row ? comments.now().composer : fresh)!;
      composer.type(text);
      if (sends) void comments.send(composer);
    });
    return stop || undefined;
  }, [comments, feed, thread, goal, text, sends]);
  return (
    <>
      <Report />
      <Comments library={team} comments={comments} open={open} onClose={() => setOpen(false)} height={height} goal={open ? came : undefined} onNewest={async () => undefined} testID={inSheet} />
    </>
  );
}

/** Every emoji over a plain page, for a comment that has one from this person. */
export const AllEmoji = ({ state }: { state: string }) => <><Report /><Sheet open onClose={() => {}} title={t("Choose a reaction")} resizable="full" scrolls testID={useMarker(state)}><EmojiList chosen={["😍"]} onChoose={() => {}} /></Sheet></>;

/** A plain page with a line of text at every height, so that something lies behind each part. */
function Report() {
  const { top } = useSafeAreaInsets();
  return (
    <ScrollView className="flex-1" contentContainerStyle={{ paddingTop: top + spaceStep(14), paddingBottom: spaceStep(40) }} contentContainerClassName="gap-4 px-5">
      <Text accessibilityRole="header" className="text-2xl font-semibold text-foreground">Q3 revenue review</Text>
      {Array.from({ length: 12 }, (_, index) => <Text key={index} className="text-base text-foreground">Net revenue closed at $4.82M, 9% above plan. Expansion in existing accounts carried the quarter, while new business slipped two weeks on average.</Text>)}
    </ScrollView>
  );
}
