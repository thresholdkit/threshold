import { ok } from "@thresholdkit/utilities";

import type { CommandHandler, LedgerCommand } from "../engineCommand";

import { readLedger } from "./catalogQueries";

export const catalogLedger: CommandHandler<LedgerCommand> = async ({ tx }) => ok({ ledger: await readLedger(tx) });
