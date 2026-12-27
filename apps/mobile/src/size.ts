import { fmtBytes } from "@reslope/ui/upload/core/files";

const gigabyte = 1024 ** 3;

/** "2.4 MB" or "1 GB". */
export const bytesText = (bytes: number) => (bytes < gigabyte ? fmtBytes(bytes) : `${(bytes / gigabyte).toFixed(1)} GB`).replace(".0 ", " ");
