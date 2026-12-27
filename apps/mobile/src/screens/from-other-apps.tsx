import { router } from "expo-router";
import { useEffect } from "react";
import { t } from "@/i18n";
import { Message } from "@/parts/message";
import { ARCHIVE_LIMIT, dropShares, useReceived, WHOLE_LIMIT, type Refusal } from "@/shares";
import { bytesText } from "@/size";

/** Opens the page for a file from another app, wherever the person is. The library calls it, which is there only after the first sign-in: before that
    the way from the welcome page to the library would close it again. */
export function useFromOtherApps() {
  const got = useReceived();
  useEffect(() => {
    if (typeof got !== "object") return;
    if (router.canDismiss()) router.dismissAll();
    router.navigate("/new-artifact");
  }, [got]);
}

/** Why another app's file did not come. */
export function Refused() {
  const got = useReceived();
  return typeof got === "string" ? <Message key={got} text={refusals()[got]} action={{ label: t("OK"), onPress: () => dropShares() }} onDone={() => dropShares()} /> : null;
}

const refusals = (): Record<Refusal, string> => ({
  unreadable: t("This file couldn’t be read. Try sharing it again."),
  kind: t("Reslope can’t publish this kind of file. It takes HTML pages, PDFs, Word and PowerPoint files, and archives."),
  large: t("This file is too large. A page or a document can have {size}, an archive {more}.", { size: bytesText(WHOLE_LIMIT), more: bytesText(ARCHIVE_LIMIT) }),
  several: t("Share one file at a time. For more than one, make an archive of them."),
  room: t("This phone doesn’t have enough free space for the file."),
});
