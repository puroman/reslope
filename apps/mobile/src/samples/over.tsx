import { useEffect, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, Text, TextInput } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Sheet, SheetScroll } from "@/parts/sheet";
import { Comments } from "@/screens/comment-list";
import { useComments } from "@/screens/comments";
import { team } from "./data";
import { useMarker } from "./marker";

/** The comments over a plain page. */
export function Reader({ state, height, resolved = false, thread, tap }: { state: string; height?: "half" | "full"; resolved?: boolean; /** The one that is open. */ thread?: string; tap?: [button: string, item: string] }) {
  const comments = useComments(team, "q3-revenue-review", "v4"), [open, setOpen] = useState(true), inSheet = useMarker(state, tap);
  useEffect(() => comments.showResolved(resolved), [comments, resolved]);
  const { open: list, resolved: old } = useSyncExternalStore(comments.subscribe, comments.now), feed = resolved ? old : list;
  useEffect(() => {
    const stop = thread && feed?.subscribe(() => {
      const row = feed.getState().rows.find(each => each.thread.id === thread);
      if (row && stop) { stop(); feed.select(row); }
    });
    return stop || undefined;
  }, [feed, thread]);
  return (
    <>
      <Report />
      <Comments library={team} comments={comments} open={open} onClose={() => setOpen(false)} height={height} testID={inSheet} />
    </>
  );
}

/** Not in the prototype: a sheet whose footer comes with what lies over its list and goes with it. It counts the taps that it gets. */
export function FooterSheet({ state }: { state: string }) {
  const inSheet = useMarker(state), [row, setRow] = useState<number>(), [done, setDone] = useState(false), [taps, setTaps] = useState(0);
  const line = (text: string, onPress: () => void) => <Pressable key={text} accessibilityRole="button" onPress={onPress} className="min-h-12 justify-center px-5 active:bg-bg-active"><Text className="text-base text-foreground">{text}</Text></Pressable>;
  return (
    <>
      <Report />
      <Sheet open onClose={() => {}} title="Rows" resizable="half" testID={inSheet} over={row === undefined ? undefined : {
        back: "Back to rows", onBack: () => setRow(undefined), button: { label: done ? "Reopen" : "Resolve", onPress: () => setDone(!done) },
        content: <SheetScroll footer>{line(`Row ${row}, tapped ${taps} times`, () => setTaps(taps + 1))}</SheetScroll>,
      }} footer={row !== undefined && !done && <TextInput accessibilityLabel="Reply" placeholder="Reply" placeholderTextColorClassName="accent-muted-foreground" className="mx-4 my-2 min-h-12 rounded-full border border-border-field px-5 text-base text-foreground" />}>
        {Array.from({ length: 12 }, (_, index) => line(`Row ${index + 1}`, () => setRow(index + 1)))}
      </Sheet>
    </>
  );
}

/** A plain page with a line of text at every height, so that something lies behind each part. */
function Report() {
  const { top } = useSafeAreaInsets();
  return (
    <ScrollView className="flex-1" contentContainerStyle={{ paddingTop: top + 56, paddingBottom: 160 }} contentContainerClassName="gap-4 px-5">
      <Text accessibilityRole="header" className="text-2xl font-semibold text-foreground">Q3 revenue review</Text>
      {Array.from({ length: 12 }, (_, index) => <Text key={index} className="text-base text-foreground">Net revenue closed at $4.82M, 9% above plan. Expansion in existing accounts carried the quarter, while new business slipped two weeks on average.</Text>)}
    </ScrollView>
  );
}
