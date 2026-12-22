#!/usr/bin/env bash

set -u

# Compose project names are shared by checkouts with the same directory name,
# so runs are serialized with a lock directory (mkdir is atomic; flock is not on macOS).
readonly LOCK_DIR="/tmp/threshold-test-integration.lock"
readonly STOP_POLL_ATTEMPTS=10
readonly STOP_POLL_INTERVAL_SECONDS=1
readonly INTERRUPT_STATUS=130
readonly TERMINATE_STATUS=143

lock_held=0
pending_status=0
snapshot_taken=0
before=""
test_pid=""

list_containers() {
  # The `-a` flag is rejected by podman-compose 1.6.0, which lists stopped containers anyway.
  podman compose ps -a -q 2>/dev/null || podman compose ps -q
}

# Hold signals until the lock or test pid is recorded, so cleanup sees complete state.
defer_signals() {
  trap 'pending_status=$INTERRUPT_STATUS' INT
  trap 'pending_status=$TERMINATE_STATUS' TERM
}

handle_signals() {
  trap 'exit "$INTERRUPT_STATUS"' INT
  trap 'exit "$TERMINATE_STATUS"' TERM

  if ((pending_status != 0)); then
    exit "$pending_status"
  fi
}

acquire_lock() {
  if ! mkdir "$LOCK_DIR" 2>/dev/null; then
    printf '%s\n' \
      "Another integration run holds $LOCK_DIR." \
      "If no integration run is active, remove it with: rmdir $LOCK_DIR" >&2
    exit 1
  fi

  lock_held=1
}

group_alive() {
  [[ -n "$test_pid" ]] && kill -0 -- "-$test_pid" 2>/dev/null
}

stop_test_group() {
  if ! group_alive; then
    return 0
  fi

  kill -TERM -- "-$test_pid" 2>/dev/null

  for ((attempt = 0; attempt < STOP_POLL_ATTEMPTS; attempt++)); do
    if ! group_alive; then
      break
    fi

    sleep "$STOP_POLL_INTERVAL_SECONDS"
  done

  if group_alive; then
    kill -KILL -- "-$test_pid" 2>/dev/null
  fi

  wait "$test_pid" 2>/dev/null
}

cleanup() {
  original_status=$?

  # Prevent recursive cleanup, and keep a second signal from aborting it.
  trap - EXIT
  trap '' INT TERM

  # Stop the test tree first so it cannot create containers while we remove them.
  stop_test_group

  cleanup_status=0

  # Without a snapshot, every container would look new, so remove nothing.
  if ((snapshot_taken)); then
    # Find containers currently belonging to this Compose project.
    current=$(list_containers)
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
  fi

  if ((lock_held)) && ! rmdir "$LOCK_DIR"; then
    echo "Could not release $LOCK_DIR" >&2
    cleanup_status=1
  fi

  # Preserve startup/test failures over cleanup failures.
  if ((original_status != 0)); then
    exit "$original_status"
  fi

  exit "$cleanup_status"
}

# Convert interruptions into normal exits so EXIT cleanup runs.
trap cleanup EXIT
defer_signals

acquire_lock
handle_signals

# Snapshot existing containers before starting anything.
before=$(list_containers)
status=$?

if ((status != 0)); then
  exit "$status"
fi

snapshot_taken=1

# Start PostgreSQL.
podman compose up -d --wait
status=$?

if ((status != 0)); then
  exit "$status"
fi

# Run integration tests in their own process group so cleanup can stop the whole tree.
# Bash runs traps only after a foreground command ends, so wait on the background job.
defer_signals
set -m
vp run test:integration </dev/null &
test_pid=$!
set +m
handle_signals

wait "$test_pid"
exit $?
