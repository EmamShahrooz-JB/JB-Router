import { useEffect, useRef, useState } from "react";
import { useLocation } from "../lib/router.jsx";

/** Thin top progress bar that plays on every navigation. */
export default function RouteProgress() {
  const { pathname } = useLocation();
  const [phase, setPhase] = useState("idle"); // idle → run → done
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return undefined;
    }
    setPhase("run");
    const done = setTimeout(() => setPhase("done"), 260);
    const idle = setTimeout(() => setPhase("idle"), 560);
    return () => {
      clearTimeout(done);
      clearTimeout(idle);
    };
  }, [pathname]);

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-[120] h-[2px]">
      <div className={`jb-route-progress jb-route-progress--${phase}`} />
    </div>
  );
}
