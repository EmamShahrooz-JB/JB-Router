// Engine-side deployment identity: delegates to the application layer so the
// whole product reports one stable id (see src/shared/utils/machineId.js).
import { getConsistentMachineId as appMachineId } from "@/shared/utils/machineId.js";

export async function getConsistentMachineId(salt = "endpoint-proxy-salt") {
  return appMachineId(salt);
}
