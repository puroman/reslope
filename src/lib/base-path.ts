import reserved from "../../config/reserved-base-paths.json";
import { validateMount } from "./requests/address";

export const validateBasePath = (path: string) => validateMount(path, reserved);
