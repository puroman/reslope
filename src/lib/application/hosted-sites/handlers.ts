// Every operation of the list and what runs it. A test checks that none is missing.
import { cloudHandlers } from "./cloud";
import { contentHandlers } from "./content";
import { domainHandlers } from "./domains";
import { grantHandlers } from "./grants";
import { hostHandlers } from "./hosts";
import { importHandlers } from "./imports";
import { managementHandlers } from "./management";
import { mediaHandlers } from "./media";
import { previewHandlers } from "./previews";
import { recordHandlers } from "./records";
import { recoveryHandlers } from "./recovery";
import { reviewHandlers } from "./reviews";
import { transferHandlers } from "./transfer";
import { webhookHandlers } from "./webhooks";
import { pluginHandlers } from "./plugins";

export const handlers = { ...managementHandlers, ...grantHandlers, ...domainHandlers, ...hostHandlers, ...contentHandlers, ...recordHandlers, ...mediaHandlers, ...transferHandlers, ...reviewHandlers, ...previewHandlers, ...recoveryHandlers, ...webhookHandlers, ...importHandlers, ...pluginHandlers, ...cloudHandlers };
