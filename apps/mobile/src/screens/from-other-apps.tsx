import { router } from "expo-router";
import { useEffect } from "react";
import { useData } from "@/data";
import { t } from "@/i18n";
import { Message } from "@/parts/message";
import { ARCHIVE_LIMIT, dropShares, useReceived, WHOLE_LIMIT, type Refusal } from "@/shares";
import { bytesText } from "@/size";

/** Brings a file from another app onto the screen, once there is a library to publish it in. */
export function FromOtherApps() {
  const got = useReceived(), signedIn = useData().accounts.current !== undefined, file = typeof got === "object";
  useEffect(() => {
    if (!got || !file || !signedIn) return;
    // Below it is the library, wherever the person was before.
    if (router.canDismiss()) router.dismissAll();
    router.navigate("/new-artifact");
  }, [got, file, signedIn]);
  return got && !file ? <Message key={got} text={refusals()[got]} action={{ label: t("OK"), onPress: () => dropShares() }} onDone={() => dropShares()} /> : null;
}

const refusals = (): Record<Refusal, string> => ({
  unreadable: t("This file couldn’t be read. Try sharing it again."),
  kind: t("Reslope can’t publish this kind of file. It takes HTML pages, PDFs, Word and PowerPoint files, and archives."),
  large: t("This file is too large. A page or a document can have {size}, an archive {more}.", { size: bytesText(WHOLE_LIMIT), more: bytesText(ARCHIVE_LIMIT) }),
  several: t("Share one file at a time. For more than one, make an archive of them."),
  room: t("This phone doesn’t have enough free space for the file."),
});
