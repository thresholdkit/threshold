# Run with Docker

This is the way to keep an instance running. To only try Threshold, use the [quick start](../README.md#quick-start).

[`compose.yaml`](../apps/backend/compose.yaml) runs the published image of the server, `ghcr.io/thresholdkit/threshold`, with its own PostgreSQL. The image is for `linux/amd64` and `linux/arm64`, and a pull needs no login. You need Docker with Compose, and neither Node.js nor Vite+. Run the commands from the root of the repository. Where Windows needs other ones, in PowerShell, both are given. All others are the same on Linux, macOS and Windows.

## Make the passwords

There are three: for the PostgreSQL superuser, for the login that owns the tables and for the login of the server. Compose reads them from the environment and from `apps/backend/.env`, which Git ignores. This writes the file. It does not replace an existing one, to which you add the three variables yourself.

On Linux and macOS:

```sh
(
  umask 077
  set -C
  for name in POSTGRES OWNER SERVER; do
    echo "THRESHOLD_${name}_PASSWORD=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
  done > apps/backend/.env
)
```

On Windows, in PowerShell, where the rights of the directory decide who can read the file:

```powershell
"POSTGRES", "OWNER", "SERVER" | ForEach-Object {
  $bytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  "THRESHOLD_${_}_PASSWORD=" + [BitConverter]::ToString($bytes).Replace("-", "")
} | Out-File -NoClobber -Encoding ascii apps/backend/.env
```

A password of your own may hold any character. In that file, put it in single quotes, so that Compose leaves a `$` as it is, write a `'` in it as `\'`, and do not end it with a `\`: Compose prints a part of a line that it cannot read. Every `docker compose` command for this file refuses a password that is missing or empty, and names its variable. `docker compose config` prints the three passwords.

## Start

```sh
docker compose -f apps/backend/compose.yaml up -d --wait
```

The first start creates the logins and the database. The server then migrates the database, writes the key of the first owner to a volume and listens on `127.0.0.1:3000`. Set `THRESHOLD_PORT` for another port.

The image is the last prerelease, `next`. To stay on one version, set `THRESHOLD_VERSION` to it, such as `0.1.0-alpha.14`, in `apps/backend/.env` beside the passwords.

## Take the key out

Copy the key out of the volume, into `owner.key`, which Git ignores. This replaces no file, and removes the key from the volume only once it is copied.

On Linux and macOS:

```sh
test ! -e owner.key &&
  docker compose -f apps/backend/compose.yaml cp server:/var/lib/threshold/owner.key owner.key &&
  docker compose -f apps/backend/compose.yaml exec server rm /var/lib/threshold/owner.key
```

On Windows, in PowerShell:

```powershell
if (Test-Path owner.key) { "owner.key exists already" } else {
  docker compose -f apps/backend/compose.yaml cp server:/var/lib/threshold/owner.key owner.key
  if ($LASTEXITCODE -eq 0) {
    docker compose -f apps/backend/compose.yaml exec server rm /var/lib/threshold/owner.key
  }
}
```

## Call the API

The key goes to `curl` through a pipe, because other users of the machine can see its arguments.

On Linux and macOS:

```sh
curl http://localhost:3000/status
echo "Authorization: Bearer $(cat owner.key)" | curl -H @- http://localhost:3000/threshold/v1/roles
```

On Windows, in PowerShell:

```powershell
Invoke-RestMethod http://localhost:3000/status
Invoke-RestMethod -Headers @{ Authorization = "Bearer $(Get-Content owner.key)" } http://localhost:3000/threshold/v1/roles
```

## Keep the key

Move it to a safe place, such as a password manager, and then delete the file. Do not lose it: the setup's [`recover`](../packages/setup-kit/README.md#recover-the-owner) needs a connection to PostgreSQL, and this file publishes none.

## Upgrade

Update the repository first, because the Compose file comes from it. Set the new `THRESHOLD_VERSION` if you use one, then pull the image and start again. The server migrates the database as it starts.

```sh
git pull
docker compose -f apps/backend/compose.yaml pull server
docker compose -f apps/backend/compose.yaml up -d --wait
```

## Build the image yourself

Build it from this repository, with [`compose.build.yaml`](../apps/backend/compose.build.yaml) as a second file. Every later `up` then needs both files too, or Compose goes back to the published image.

```sh
docker compose -f apps/backend/compose.yaml -f apps/backend/compose.build.yaml up -d --build --wait
```

## Run a second server

Give the port as a range, one port for each. From then on, every `up` command of this section needs the same port range and `--scale server=2`, also for an upgrade or a new password. Without them, Compose goes back to one server.

On Linux and macOS:

```sh
THRESHOLD_PORT=3000-3001 docker compose -f apps/backend/compose.yaml up -d --wait --scale server=2
```

On Windows, in PowerShell:

```powershell
$env:THRESHOLD_PORT = "3000-3001"
docker compose -f apps/backend/compose.yaml up -d --wait --scale server=2
```

## Stop

This keeps the data. The server first finishes the requests under way, which takes up to 10 minutes during an apply:

```sh
docker compose -f apps/backend/compose.yaml stop
```

## Remove everything

This removes the data and the key volume included. This cannot be undone.

```sh
docker compose -f apps/backend/compose.yaml down --volumes
```

## Keep in mind

- The connection to PostgreSQL inside the Compose network is not encrypted, and PostgreSQL publishes no port. Do not use this file to reach a database on another host.
- The server holds the password of the login that owns the tables, which row level security does not restrict. It needs it to [migrate the database and give its own login the rights](../packages/server/README.md#what-a-start-does-to-the-database) at each start.
- Changing a password variable later does not change the login: the logins are made once, on an empty volume. Change the password in PostgreSQL, such as with `docker compose -f apps/backend/compose.yaml exec postgres psql -U postgres -c '\password threshold_server'`, then the variable, then run `up -d --wait --force-recreate`.
- If the very first start fails while PostgreSQL creates the logins, remove everything and start again: it does not repeat that step on a volume with data.
