bump: patch

- Kit: a module whose pinned tool writes files into a project records that output at the pin, in `modules/<id>/tool-output.json` (`openspec`: `openspec init` at 1.10.0). The tests replay it next to every other module and run the gate, so a guard that refuses what another module's tool generates goes red in the kit before it does in a project. `node bin/record-tool-output.mjs <id>` rewrites the recording after a change of pin; a test fails while it lags behind. A pair that cannot work together is declared on both sides with `incompatible` in `module.json`, with the guard that fails; the tests expect that guard to go red and both convention pages to say so.

By hand: nothing.
