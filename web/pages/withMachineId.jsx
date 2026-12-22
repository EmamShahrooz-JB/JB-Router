import { lazy } from "react";
import { useMachineId } from "../lib/useSystemInfo.js";

/**
 * Upstream renders these pages on the server and passes the machine id as a
 * prop. Here the page is a lazy client component and the id comes from
 * /api/system.
 */
export function withMachineId(loader, extraProps) {
  const Page = lazy(loader);
  return function MachineIdPage(props) {
    const machineId = useMachineId();
    return <Page {...props} {...(extraProps ? extraProps(props) : null)} machineId={machineId} />;
  };
}
