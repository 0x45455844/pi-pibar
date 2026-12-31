/**
 * The reviewer profile's temperature. Bind the role, nothing else — the number lives
 * in pibar's config home (`$PIBAR_HOME/config/delegate-temperature.json`, injected as
 * `DELEGATE_ROLE_TEMPERATURE_CONFIG`) and the mechanism in
 * `./role-temperature.ts`. Named by `profiles.reviewer.extensions` in
 * `~/.pi-pkgs/pibar/profiles/sd.json` (the conductor's own policy); NOT in this
 * package's manifest, because a parent session has no role.
 */
import { roleTemperature } from "./role-temperature.ts";

export default roleTemperature("reviewer");
