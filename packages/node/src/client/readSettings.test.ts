import { describe, expect, it } from "vite-plus/test";

import { createThreshold } from "./createThreshold";

const settings = { host: "https://threshold.example.com", key: "thr_secret-key" };
const structure = { grants: {}, version: null };

const notUrl = "The setting `host` is not an http or https URL without credentials, a query or a hash.";
const notKey = "The setting `key` is not an API key: it is empty, or has a space, a comma or another sign.";
const notTarget = "The setting `target` is not a target: it is empty, or has a space or another sign.";

describe("the settings of a client", () => {
  // The messages are whole, so no value is in them.
  it.each([
    { given: { host: "" }, message: notUrl, name: "an empty host" },
    { given: { host: "threshold.example.com" }, message: notUrl, name: "a host without a scheme" },
    { given: { host: "ftp://threshold.example.com" }, message: notUrl, name: "a host of another scheme" },
    { given: { host: "https://user@threshold.example.com" }, message: notUrl, name: "a host with a user" },
    { given: { host: "https://:word@threshold.example.com" }, message: notUrl, name: "a host with a password" },
    { given: { host: "https://threshold.example.com?a=1" }, message: notUrl, name: "a host with a query" },
    { given: { host: "https://threshold.example.com?" }, message: notUrl, name: "a host with an empty query" },
    { given: { host: "https://threshold.example.com#a" }, message: notUrl, name: "a host with a hash" },
    { given: { key: "" }, message: notKey, name: "an empty key" },
    { given: { key: "thr_secret key" }, message: notKey, name: "a key with a space" },
    { given: { key: "thr_secret-key\n" }, message: notKey, name: "a key with a line break" },
    { given: { key: "thr_secret,key" }, message: notKey, name: "a key with a comma" },
    { given: { key: "thr_secret-kéy" }, message: notKey, name: "a key that no header carries" },
    { given: { target: "" }, message: notTarget, name: "an empty target" },
    { given: { target: "instance:a\r\n" }, message: notTarget, name: "a target with a line break" }
  ])("refuses $name", ({ given, message }) => {
    const created = () => createThreshold({ ...settings, ...given, structure });

    expect(created).toThrow(
      expect.objectContaining({ code: "invalid_setting", message, requestId: null, status: null })
    );
  });

  // As from an unset variable of the environment in plain JavaScript.
  it.each([
    { message: notUrl, setting: "host" },
    { message: notKey, setting: "key" }
  ])("refuses a missing $setting", ({ message, setting }) => {
    const created = () => createThreshold({ ...settings, [setting]: undefined, structure });

    expect(created).toThrow(expect.objectContaining({ code: "invalid_setting", message }));
  });

  it.each(["http://localhost:3000", "https://threshold.example.com/prefix/"])("takes the host %s", (host) => {
    expect(() => createThreshold({ ...settings, host, structure })).not.toThrow();
  });
});
