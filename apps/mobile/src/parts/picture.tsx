import { Image, type ImageProps } from "react-native";

/** The only place that shows a picture. It takes addresses on this phone and no others, so nothing here can ask a server. */
export const Picture = ({ address, ...more }: Omit<ImageProps, "source"> & { address: string }) =>
  /^(file|data):/.test(address) && <Image source={{ uri: address }} resizeMethod="resize" fadeDuration={0} {...more} />;
