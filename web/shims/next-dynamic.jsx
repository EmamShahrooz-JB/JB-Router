// `next/dynamic` compatibility built on React.lazy + Suspense.
import { lazy, Suspense } from "react";

export default function dynamic(loader, options = {}) {
  const Lazy = lazy(async () => {
    const mod = await loader();
    return { default: mod?.default ?? mod };
  });
  const Loading = options.loading;
  function DynamicComponent(props) {
    return (
      <Suspense fallback={Loading ? <Loading /> : null}>
        <Lazy {...props} />
      </Suspense>
    );
  }
  DynamicComponent.displayName = "Dynamic";
  return DynamicComponent;
}
