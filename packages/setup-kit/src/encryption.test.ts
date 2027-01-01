import { describeCause } from "@thresholdkit/boot";
import { readConfig } from "@thresholdkit/settings";
// What the setup asks about encryption, and what the settings then hold.
import { assert, describe, expect, it, vi } from "vite-plus/test";

import { toServerSettings } from "./serverSettings";
import { askEncryption } from "./setupByAsking";

const login = (name: string) => ({ exists: true, name, password: "secret" });
const parts = { database: { exists: true, name: "threshold" }, owner: login("owner"), server: login("server") };
const checked = { rejectUnauthorized: true };

describe("encrypting the connections", () => {
  it.each([
    { asked: 0, encrypted: false, host: "localhost" },
    { asked: 0, encrypted: false, host: "127.8.0.1" },
    { asked: 0, encrypted: false, host: "::1" },
    { asked: 0, encrypted: false, host: "/var/run/postgresql" },
    { asked: 1, encrypted: true, host: "db.example.com" },
    { asked: 1, encrypted: true, host: "10.0.0.5" },
    { asked: 1, encrypted: true, host: "127.example.com" }
  ])("asks $asked times for $host", async ({ asked, encrypted, host }) => {
    const encrypt = vi.fn(async () => true);

    expect(await askEncryption({ host, prompts: { encrypt } })).toBe(encrypted);
    expect(encrypt).toHaveBeenCalledTimes(asked);
  });

  it.each([
    { encrypted: true, ssl: checked, what: "sslmode=require" },
    { encrypted: false, ssl: false, what: "no sslmode" }
  ])("writes $what into both URLs, so the server connects as the setup did", ({ encrypted, ssl }) => {
    const settings = toServerSettings({ address: { encrypted, host: "db.example.com", port: 5432 }, parts });
    const read = readConfig([settings]);

    assert(read.ok);
    expect(read.config.database.connection.ssl).toStrictEqual(ssl);
    expect(read.config.maintenance.connection.ssl).toStrictEqual(ssl);
    expect(Object.values(settings).map((url) => url.includes("sslmode=require"))).toStrictEqual([encrypted, encrypted]);
  });

  it.each([
    {
      cause: new Error("The server does not support SSL connections"),
      said: "the server does not accept encrypted connections"
    },
    {
      cause: Object.assign(new Error("self-signed certificate"), { code: "DEPTH_ZERO_SELF_SIGNED_CERT" }),
      said: "the server's certificate could not be verified"
    }
  ])("says in words that $said", ({ cause, said }) => {
    expect(describeCause(cause)).toContain(said);
  });
});
