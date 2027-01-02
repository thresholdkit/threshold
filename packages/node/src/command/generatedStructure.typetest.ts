// What `generate` writes is a structure that a client takes: the module is the snapshot of the command's test.
import { createThreshold } from "../client/createThreshold";
import { structure } from "./generatedStructure.testUtils";

const MONTH_DAYS = 30;
const HALF_STORAGE = 2.5;
const th = createThreshold({ host: "https://threshold.example.com", key: "key", structure });

export const conditions = () => [
  th.grant("history-days").is((q) => q.gte(MONTH_DAYS)),
  th.grant("models").includes("gpt"),
  th.grant("sso"),
  th.grant("storage").is((q) => q.lt(HALF_STORAGE)),
  th.grant("tier").is("priority")
];
