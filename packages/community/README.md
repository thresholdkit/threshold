# @thresholdkit/community

The composition of the Threshold Community Edition, written once for everything that runs it: no modules, the instance as its only scope and no tenants. This package declares it and does nothing else. It reads no settings, opens no connection and starts nothing.

**Status:** pre-1.0. APIs can change before 1.0.

## Use it

It exports `composition` and its `tenancy`. [Start an instance](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md#start-an-instance) with the composition:

```ts
import { composition } from "@thresholdkit/community";
import { createThreshold } from "@thresholdkit/server";

const threshold = createThreshold({ composition, config, onPoolError, secrets });
```

`composition.tracks` are the [migration tracks](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md#concepts) that its database needs. An app with modules or tenants of its own declares its own composition with [`gateway`](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md) and does not use this package.

## Related packages

- [`gateway`](https://github.com/thresholdkit/threshold/blob/main/packages/gateway/README.md) declares a composition.
- [`server`](https://github.com/thresholdkit/threshold/blob/main/packages/server/README.md) starts an instance from one.

## License

[AGPL-3.0-only](./LICENSE)
