import * as accounts from "@/lib/db-accounts";
import * as admin from "@/lib/db-admin";
import * as connection from "@/lib/db";
import * as folders from "@/lib/db-folders";
import * as shares from "@/lib/db-shares";
import * as sites from "@/lib/db-sites";
import * as uploads from "@/lib/db-uploads";

/** Every area's queries on the configured database, for the suites that check them all on each one. */
export const queries = { ...connection, ...accounts, ...admin, ...folders, ...shares, ...sites, ...uploads };
