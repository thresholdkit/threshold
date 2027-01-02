// Every case here must fail to compile. An unused directive fails `vp check`, so a check that stops refusing is noticed.
import { defineConfig } from "./defineConfig";

export const unknownSetting = () =>
  defineConfig({
    // @ts-expect-error a config has no such setting
    catalogFile: "catalog.ts"
  });

export const secretKey = () =>
  defineConfig({
    // @ts-expect-error the setting is named `key`
    secretKey: "key"
  });

export const hostOfWrongType = () =>
  defineConfig({
    // @ts-expect-error the host is a text
    host: new URL("https://threshold.example.com")
  });
