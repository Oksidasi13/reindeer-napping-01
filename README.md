# Caught Napping

[![bounty](https://make.fun/badge/u-gemsen-one-image-santa-s-reindeer-caught-napping-on-b6bf37df.svg)](https://make.fun/bounty/u-gemsen-one-image-santa-s-reindeer-caught-napping-on-b6bf37df)
[![rank](https://make.fun/badge/u-gemsen-one-image-santa-s-reindeer-caught-napping-on-b6bf37df/Oksidasi13/reindeer-napping-01/rank.svg)](https://make.fun/bounty/u-gemsen-one-image-santa-s-reindeer-caught-napping-on-b6bf37df)
[![reward](https://make.fun/badge/u-gemsen-one-image-santa-s-reindeer-caught-napping-on-b6bf37df/Oksidasi13/reindeer-napping-01/reward.svg)](https://make.fun/bounty/u-gemsen-one-image-santa-s-reindeer-caught-napping-on-b6bf37df)

A wordless Christmas Eve gag drawn entirely in code: Santa's reindeer sprawled
fast asleep in the snow, harness half on — chest strap buckled with bells, the
belly strap dangling loose with its buckle open in the snow, reins slack. Head
on a gift-box pillow, tongue out with a drool icicle, sleep bubbles rising,
alarm clock ringing ignored at its nose, while the loaded sleigh waits and
Santa stands arms-crossed, boot tapping.

`main.ts` is a dependency-free Node program with a small software rasterizer
(2x supersampled) that paints the scene and writes a 1024x1024 PNG to
`(MAKEFUN_OUTPUT_DIR || "/output")/entry.png`. Deterministic: two runs are
byte-identical.

Run: `node main.ts`
