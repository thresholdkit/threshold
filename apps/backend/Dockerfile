# syntax=docker/dockerfile:1.29.0@sha256:572cebbc2b15e6f84c077742952674889cb63cd5e9b80abdffcbe587b6f19183
# The image of the Community Edition's server. Its build context is the root of the repository.

# The stages that build run on the platform of the builder: what they make is the same for every architecture.
FROM --platform=$BUILDPLATFORM ghcr.io/voidzero-dev/vite-plus:1.12.0@sha256:3f8cc3c3c4e1ae9f506a369ac9552774e8bb51c32546f35a5dd2d41f6a49be2a AS manifests
WORKDIR /app
COPY --chown=vp:vp package.json pnpm-lock.yaml pnpm-workspace.yaml .node-version ./
COPY --chown=vp:vp --parents apps/*/package.json packages/*/package.json ./

FROM manifests AS build
RUN vp install --frozen-lockfile --ignore-scripts
COPY --chown=vp:vp . .
RUN vp run --filter '@thresholdkit/backend...' build

# A tree of what runs: a fresh install of the production dependencies, and the build of the app and of its packages.
FROM manifests AS production
# The optional dependencies are binaries of one platform, such as the TypeScript compiler. None of them runs the server.
RUN vp install --frozen-lockfile --prod --ignore-scripts --no-optional -- --filter-prod '@thresholdkit/backend...'
RUN --mount=type=bind,from=build,source=/app,target=/build <<'EOF'
set -eu
mkdir /tmp/keys /tmp/runtime
cp -a node_modules /build/LICENSE /tmp/runtime/
projects="$(vp pm list --recursive --parseable -- --depth=-1 --filter-prod '@thresholdkit/backend...')"
for project in $projects; do
  path="${project#/app/}"
  mkdir -p "/tmp/runtime/$path"
  cp -a "$path/package.json" "/build/$path/dist" "/tmp/runtime/$path/"
  if [ -e "$path/node_modules" ]; then cp -a "$path/node_modules" "/tmp/runtime/$path/"; fi
  if [ -e "/build/$path/LICENSE" ]; then cp "/build/$path/LICENSE" "/tmp/runtime/$path/"; fi
done
# What the server never reads: the compiler and the Node.js types, which the install resolves for an optional peer and
# for type packages, and the source maps and TypeScript sources of the dependencies.
store=/tmp/runtime/node_modules/.pnpm
rm -rf "$store"/typescript@* "$store"/@typescript+* "$store"/@types+node@* "$store"/undici-types@*
find /tmp/runtime/node_modules -type f \( -name '*.map' -o -name '*.ts' -o -name '*.mts' -o -name '*.cts' \) -delete
find /tmp/runtime -xtype l -delete
test -f /tmp/runtime/apps/backend/dist/main.mjs
EOF

# The same Node.js version as `.node-version`.
FROM node:26.15.1-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e
LABEL org.opencontainers.image.title="Threshold Community Edition" \
  org.opencontainers.image.description="The server of the Threshold Community Edition" \
  org.opencontainers.image.source="https://github.com/thresholdkit/threshold" \
  org.opencontainers.image.licenses="AGPL-3.0-only"
ENV NODE_ENV=production
# The server does not use npm, whose own dependencies would add their vulnerabilities to the image. Without `-f`, so that
# the build fails when a newer base image keeps npm elsewhere.
RUN rm -r /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
WORKDIR /app
# Owned by root, so that the server cannot change what it runs.
COPY --from=production --chown=root:root /tmp/runtime ./
# For the key of the first owner. A new named volume that is mounted here takes this owner.
COPY --from=production --chown=node:node /tmp/keys /var/lib/threshold
USER node
EXPOSE 3000
# Node.js itself, so that a SIGTERM reaches the server.
CMD ["node", "apps/backend/dist/main.mjs"]
