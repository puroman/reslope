// Every operation of the list and what runs it. A test checks that none is missing.
import { contentHandlers } from "./content";
import { domainHandlers } from "./domains";
import { grantHandlers } from "./grants";
import { hostHandlers } from "./hosts";
import { managementHandlers } from "./management";

export const handlers = { ...managementHandlers, ...grantHandlers, ...domainHandlers, ...hostHandlers, ...contentHandlers };
