import { uploadFileKind } from "@reslope/contracts/upload-contract";
import { Redirect, router, useFocusEffect } from "expo-router";
import { useCallback, useEffect } from "react";
import { BackHandler, Platform } from "react-native";
import { useBusy } from "@/parts/busy";
import { NewArtifact } from "@/screens/new-artifact";
import { dropShares, useReceived } from "@/shares";

/** A file from another app, before it is an artifact. */
export default function New() {
  const share = useReceived(), file = typeof share === "object" ? share : undefined;
  useEffect(() => file && (() => dropShares(file)), [file]);
  useBusy();
  useFocusEffect(useCallback(() => BackHandler.addEventListener("hardwareBackPress", () => { leave(); return true; }).remove, []));
  if (!file) return <Redirect href="/" />;
  return <NewArtifact key={file.file.uri} file={file} onCancel={leave} onPublished={({ library, slug, title }) => router.replace({ pathname: "/artifact/[slug]", params: {
    slug, title, library: library.id, published: "1", ...(uploadFileKind(file.name) === "document" && { kind: "document" }) } })} />;
}

/** Android goes back to the other app. An iPhone lets no app do that, so there the library is next. */
function leave() {
  router.dismissTo("/");
  if (Platform.OS === "android") BackHandler.exitApp();
}
