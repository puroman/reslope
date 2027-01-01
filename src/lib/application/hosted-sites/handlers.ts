// Every operation of the list and what runs it. A test checks that none is missing.
import { grantHandlers } from "./grants";
import { managementHandlers } from "./management";

export const handlers = { ...managementHandlers, ...grantHandlers };
