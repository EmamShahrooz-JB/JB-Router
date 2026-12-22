import Link from "next/link";
import BrandMark from "@/shared/components/BrandMark";
import { APP_INFO } from "@/shared/constants/appInfo.gen.js";
import { Panel, Row, ExternalLink } from "../components/Panels.jsx";

const HIGHLIGHTS = [
  { icon: "api", title: "One endpoint", text: "OpenAI, Anthropic and Gemini compatible APIs in front of every provider you connect." },
  { icon: "alt_route", title: "Fallback and combos", text: "Chain models and accounts so a rate limit on one moves the request to the next." },
  { icon: "bar_chart", title: "Usage you can see", text: "Tokens, cost and quota per provider, key and model." },
  { icon: "cloud", title: "No server to run", text: "Runs on Cloudflare Workers with its data in a Durable Object. Nothing to patch or keep online." },
];

export default function AboutPage() {
  const up = APP_INFO.upstream || {};
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <section className="flex flex-col items-center gap-3 rounded-[24px] lg-surface px-5 py-8 text-center">
        <BrandMark size={64} className="rounded-[19px] shadow-lg ring-1 ring-black/5 dark:ring-white/10" />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-text-main">{APP_INFO.name}</h1>
          <p className="mt-0.5 text-sm text-text-muted">{APP_INFO.tagline}</p>
        </div>
        <p className="max-w-xl text-sm leading-relaxed text-text-muted">{APP_INFO.description}</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <span className="rounded-full bg-black/5 px-2.5 py-0.5 font-mono text-xs text-text-main dark:bg-white/10">v{APP_INFO.version}</span>
          <span className="rounded-full bg-black/5 px-2.5 py-0.5 text-xs text-text-main dark:bg-white/10">{APP_INFO.license} license</span>
          <span className="rounded-full bg-black/5 px-2.5 py-0.5 text-xs text-text-main dark:bg-white/10">{APP_INFO.platform}</span>
        </div>
      </section>

      <div className="jb-stagger grid gap-3 sm:grid-cols-2">
        {HIGHLIGHTS.map((h) => (
          <div key={h.title} className="jb-lift flex gap-3 rounded-[18px] lg-surface p-4">
            <span aria-hidden="true" className="material-symbols-outlined flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-primary/10 text-[20px] text-primary">{h.icon}</span>
            <div>
              <h2 className="text-sm font-medium text-text-main">{h.title}</h2>
              <p className="mt-0.5 text-xs leading-relaxed text-text-muted">{h.text}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Project" icon="badge">
          <dl>
            <Row label="Created by">{APP_INFO.creator}</Row>
            <Row label="Version">v{APP_INFO.version}</Row>
            <Row label="License">{APP_INFO.license}</Row>
            <Row label="Source"><ExternalLink href={APP_INFO.repository}>GitHub</ExternalLink></Row>
            <Row label="Report a problem"><ExternalLink href={`${APP_INFO.repository}/issues`}>Issues</ExternalLink></Row>
            <Row label="Status"><Link href="/dashboard/jb-router" className="jb-focus rounded font-medium text-primary hover:underline">Runtime and updates</Link></Row>
          </dl>
        </Panel>

        <Panel title="Credits" icon="favorite">
          <p className="text-sm leading-relaxed text-text-muted">
            {APP_INFO.name} is a Cloudflare Workers port of{" "}
            <ExternalLink href={up.repository}>{up.name}</ExternalLink>
            {up.basedOnVersion ? `, based on version ${up.basedOnVersion}` : ""}. The routing engine, provider support and
            dashboard design come from that project and its contributors, used under the {up.license} license.
          </p>
          <p className="mt-2 text-sm leading-relaxed text-text-muted">
            The original copyright notice is kept in <code className="font-mono text-xs text-text-main">LICENSE.upstream</code> in the repository.
          </p>
        </Panel>
      </div>
    </div>
  );
}
