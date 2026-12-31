/**
 * The reviewer profile's repeat guard. Bind the role, nothing else — the numbers live
 * in pibar's config home (`$PIBAR_HOME/config/delegate-repeat.json`, injected as
 * `DELEGATE_REPEAT_CONFIG`) and the mechanism in
 * `./delegate-repeat-guard.ts`. Named by `profiles.reviewer.extensions` in
 * `~/.pi-pkgs/pibar/profiles/sd.json` (the conductor's own policy); NOT in this
 * package's manifest, because a parent session has no role.
 */
import { delegateRepeatGuard } from "./delegate-repeat-guard.ts";

export default delegateRepeatGuard("reviewer");
