
#!/usr/bin/env bash

set -u

# Snapshot existing containers before starting anything.
before=$(podman compose ps -a -q)
status=$?

if ((status != 0)); then
  exit "$status"
fi

cleanup() {
  original_status=$?

  # Prevent recursive cleanup.
  trap - EXIT INT TERM

  cleanup_status=0

  # Find containers currently belonging to this Compose project.
  current=$(podman compose ps -a -q)
  query_status=$?

  if ((query_status != 0)); then
    cleanup_status=$query_status
  else
    while IFS= read -r id; do
      [[ -z "$id" ]] && continue

      # Never touch containers that existed before this invocation.
      if grep -Fqx -- "$id" <<< "$before"; then
        continue
      fi

      # Missing containers are already cleaned up.
      if podman container exists "$id"; then
        if ! podman rm -f "$id"; then
          cleanup_status=1
        fi
      else
        exists_status=$?

        # Podman returns 1 when the container does not exist.
        if ((exists_status != 1)); then
          cleanup_status=$exists_status
        fi
      fi
    done <<< "$current"
  fi

  # Preserve startup/test failures over cleanup failures.
  if ((original_status != 0)); then
    exit "$original_status"
  fi

  exit "$cleanup_status"
}

# Convert interruptions into normal exits so EXIT cleanup runs.
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Start PostgreSQL.
podman compose up -d --wait
status=$?

if ((status != 0)); then
  exit "$status"
fi

# Run integration tests.
vp run test:integration
exit $?
