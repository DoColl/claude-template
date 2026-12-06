# Device run

**Draft until it has been run** (`docs/runbook/README.md`). Followed before a pull request that changes the client app is opened or marked ready (`docs/conventions/app-verification.md`). The result goes on the `Device run:` line of the pull request's review record.

## Target platforms

<!-- TODO(harness): the platforms the app ships on (web, Android, iOS, desktop…), one line each, with the simulator, emulator or browser it is run on. -->

## Steps

<!-- TODO(harness): numbered steps, each a command or an observable check: install, build, start the app on each platform, run the end-to-end suite, then check by hand the flow the change touches. Or one line pointing to the runbook the project already has. -->

## Without a device

A session with neither a simulator nor an emulator (a container in the cloud) runs these steps on a machine that has one, through a remote session on the owner's computer where it has that access. Where it has none, the `Device run:` line says `open point` and why, and the owner is told; a reading of the code never stands in for the run.

<!-- TODO(harness): which machine has the devices and how a session reaches it, if any. -->

## Known pitfalls

<!-- TODO(harness): what has gone wrong before (a cache to clear, a port, a signing step, a flaky test and what it means). -->
