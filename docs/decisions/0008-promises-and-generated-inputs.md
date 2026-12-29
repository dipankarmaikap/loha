# 8. Promises are checked by running them

`requires` and `ensures` are ordinary conditions. Checked programs test them on each call; plain release builds leave them out.

`loha test` calls each function that has promises with generated inputs: extremes, small values, and values near the numbers written in the function. The inputs are the same on every run, so a failure can be repeated. A failing input is made simpler step by step before it is shown.

Functions that reach files, the network, C or `unsafe` are skipped, because random inputs could do damage there.
