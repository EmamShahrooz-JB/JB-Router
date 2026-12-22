import { useT } from "../i18n.js";
import { Icon } from "../ui.jsx";

const STEPS = ["connect", "password", "address", "deploy"];

/** Where the user is in the first installation: four steps, one line. */
export default function Rail({ current }) {
  const t = useT();
  const index = STEPS.indexOf(current);
  return (
    <ol className="mx-auto mb-6 flex w-full max-w-2xl items-center gap-2 px-1 sm:mb-8 sm:gap-3" aria-label={t("rail.label")}>
      {STEPS.map((id, i) => {
        const state = i < index ? "done" : i === index ? "current" : "todo";
        return (
          <li key={id} className={`flex items-center gap-2 sm:gap-3 ${i < STEPS.length - 1 ? "flex-1" : ""}`} aria-current={state === "current" ? "step" : undefined}>
            <span className="rail-dot tabular-nums" data-state={state}>
              {state === "done" ? <Icon name="check" size={17} /> : i + 1}
            </span>
            <span className={`text-sm font-semibold whitespace-nowrap ${state === "current" ? "" : "hidden text-text-muted sm:inline"}`}>{t(`rail.${id}`)}</span>
            {i < STEPS.length - 1 && <span className="rail-line" data-done={i < index} />}
          </li>
        );
      })}
    </ol>
  );
}
