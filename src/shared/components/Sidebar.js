"use client";

import { useState, useEffect, useRef } from "react";
import PropTypes from "prop-types";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/shared/utils/cn";
import { APP_CONFIG } from "@/shared/constants/config";
import { MEDIA_PROVIDER_KINDS } from "@/shared/constants/providers";
import useSettingsStore from "@/store/settingsStore";
import { useSlidingIndicator, pillStyle } from "@/shared/hooks/useSlidingIndicator";
import BrandMark from "./BrandMark";
import { useUpdateStatus } from "@/shared/services/updatesClient.js";

const VISIBLE_MEDIA_KINDS = ["embedding", "image", "video", "tts", "stt", "systemone"];
// Combined entry: webSearch + webFetch share one page at /dashboard/media-providers/web
const COMBINED_WEB_ITEM = { id: "web", label: "Web Fetch & Search", icon: "travel_explore", href: "/dashboard/media-providers/web" };

const navItems = [
  { href: "/dashboard/endpoint", label: "Endpoint & Key", icon: "api" },
  { href: "/dashboard/providers", label: "Providers", icon: "dns" },
  { href: "/dashboard/combos", label: "Combo & Vision Adapter", icon: "layers" },
  { href: "/dashboard/usage", label: "Usage", icon: "bar_chart" },
  { href: "/dashboard/quota", label: "Quota Tracker", icon: "data_usage" },
  { href: "/dashboard/token-saver", label: "Token Saver", icon: "savings" },
  { href: "/dashboard/cli-tools", label: "CLI Tools", icon: "terminal" },
];

const systemItems = [
  { href: "/dashboard/proxy-pools", label: "Proxy Pools", icon: "lan" },
  { href: "/dashboard/skills", label: "Skills", icon: "extension" },
  { href: "/dashboard/console-log", label: "Console Log", icon: "monitor" },
  { href: "/dashboard/translator", label: "Translator", icon: "translate", requires: "enableTranslator" },
  { href: "/dashboard/profile", label: "Settings", icon: "settings" },
];

const aboutItems = [
  { href: "/dashboard/jb-router", label: "JB-Router", icon: "hub" },
  { href: "/dashboard/versions", label: "Version Management", icon: "history" },
  { href: "/dashboard/about", label: "About", icon: "info" },
];

function NavLink({ item, active, onClose, dense = false, badge }) {
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      onClick={onClose}
      className={cn(
        "lg-nav-item jb-focus flex items-center rounded-full transition-all group",
        dense ? "gap-2 px-3.5 py-1" : "gap-2.5 px-3 py-1",
        active ? "lg-nav-active text-text-main" : "text-text-muted hover:text-text-main"
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "material-symbols-outlined jb-nav-icon",
          dense ? "text-[11px]" : "text-[12px]",
          active ? "fill-1 text-primary" : "group-hover:text-primary"
        )}
      >
        {item.icon}
      </span>
      <span className={cn("text-[13px]", !dense && "font-medium")}>{item.label}</span>
      {badge}
    </Link>
  );
}

NavLink.propTypes = {
  item: PropTypes.shape({ href: PropTypes.string, label: PropTypes.string, icon: PropTypes.string }).isRequired,
  active: PropTypes.bool,
  onClose: PropTypes.func,
  dense: PropTypes.bool,
  badge: PropTypes.node,
};

function SectionLabel({ children }) {
  return (
    <p className="px-3 text-[11px] font-semibold text-text-muted uppercase tracking-wider mb-1.5">{children}</p>
  );
}

SectionLabel.propTypes = { children: PropTypes.node };

export default function Sidebar({ onClose }) {
  const pathname = usePathname() || "";
  const onMediaPage = pathname.startsWith("/dashboard/media-providers");
  const [mediaOpen, setMediaOpen] = useState(onMediaPage);
  const [flags, setFlags] = useState({});
  const updateStatus = useUpdateStatus({ delayMs: 1500 });
  const update = updateStatus?.available ? updateStatus.release : null;

  useEffect(() => {
    let active = true;
    useSettingsStore.getState().fetchSettings().then((data) => {
      if (active && data) setFlags({ enableTranslator: !!data.enableTranslator });
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  // Open the accordion when the user lands on a media page from elsewhere.
  useEffect(() => {
    if (onMediaPage) setMediaOpen(true);
  }, [onMediaPage]);

  // One pill slides to the active entry. Until it is measured (or while this
  // sidebar is hidden) every entry keeps its own static highlight.
  const navRef = useRef(null);
  const pill = useSlidingIndicator(navRef, ".lg-nav-active", `${pathname}|${mediaOpen}`);

  // Release check runs in the background; it must never block the UI.
  const isActive = (href) => {
    if (href === "/dashboard/endpoint") {
      return pathname === "/dashboard" || pathname.startsWith("/dashboard/endpoint");
    }
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  return (
    <aside aria-label="Sidebar" className="jb-sidebar-enter flex w-72 flex-col lg-glass-strong lg-pane rounded-[28px] overflow-hidden transition-colors duration-300 h-full">
      {/* Logo */}
      <div className="px-5 pt-5 pb-3 flex flex-col gap-2">
        <Link href="/dashboard" onClick={onClose} className="jb-focus flex items-center gap-3 rounded-[14px] group">
          <div className="flex flex-col gap-1.5 min-w-0">
            <BrandMark variant="wordmark" size={23} title={APP_CONFIG.name} className="text-text-main transition-transform duration-300 origin-left group-hover:scale-[1.03]" />
            <span className="text-xs text-text-muted">v{APP_CONFIG.version}</span>
          </div>
        </Link>
        {update && (
          <Link
            href="/dashboard/versions"
            onClick={onClose}
            className="jb-fade-in jb-focus flex items-center gap-2 rounded-[12px] border border-green-500/25 bg-green-500/10 px-2.5 py-1.5 text-[11px] font-medium text-green-700 dark:text-green-400 hover:bg-green-500/15 transition-colors"
          >
            <span aria-hidden="true" className="material-symbols-outlined text-[14px]">upgrade</span>
            <span className="truncate">Update available: v{update.version}</span>
          </Link>
        )}
      </div>

      {/* Navigation */}
      <nav ref={navRef} aria-label="Main navigation" className={cn("relative flex-1 px-3 py-1 space-y-0.5 overflow-y-auto custom-scrollbar", pill.rect && "jb-nav-sliding")}>
        <span aria-hidden="true" data-animate={pill.animate} className="jb-pill jb-nav-pill" style={pillStyle(pill.rect)} />
        {navItems.map((item) => (
          <NavLink key={item.href} item={item} active={isActive(item.href)} onClose={onClose} />
        ))}

        <div className="pt-4 mt-2 space-y-0.5">
          <SectionLabel>System</SectionLabel>

          {/* Media Providers accordion */}
          <button
            type="button"
            aria-expanded={mediaOpen}
            aria-controls="media-providers-subnav"
            onClick={() => setMediaOpen((v) => !v)}
            className={cn(
              "w-full lg-nav-item jb-focus flex items-center gap-2.5 px-3 py-1 rounded-full transition-all group",
              onMediaPage && !mediaOpen ? "lg-nav-active text-text-main" : "text-text-muted hover:text-text-main"
            )}
          >
            <span aria-hidden="true" className="material-symbols-outlined jb-nav-icon text-[12px] group-hover:text-primary">perm_media</span>
            <span className="text-[13px] font-medium flex-1 text-left">Media Providers</span>
            <span aria-hidden="true" data-open={mediaOpen} className="material-symbols-outlined jb-chevron text-[10px]">expand_more</span>
          </button>
          <div id="media-providers-subnav" data-open={mediaOpen} className="jb-collapse" inert={!mediaOpen}>
            <div className="pl-3 space-y-0.5">
              {MEDIA_PROVIDER_KINDS.filter((k) => VISIBLE_MEDIA_KINDS.includes(k.id)).map((kind) => (
                <NavLink
                  key={kind.id}
                  dense
                  item={{ href: `/dashboard/media-providers/${kind.id}`, label: kind.label, icon: kind.icon }}
                  active={isActive(`/dashboard/media-providers/${kind.id}`)}
                  onClose={onClose}
                />
              ))}
              <NavLink dense item={COMBINED_WEB_ITEM} active={isActive(COMBINED_WEB_ITEM.href)} onClose={onClose} />
            </div>
          </div>

          {systemItems
            .filter((item) => !item.requires || flags[item.requires])
            .map((item) => (
              <NavLink key={item.href} item={item} active={isActive(item.href)} onClose={onClose} />
            ))}
        </div>

        <div className="pt-4 mt-2 space-y-0.5 pb-2">
          <SectionLabel>{APP_CONFIG.name}</SectionLabel>
          {aboutItems.map((item) => (
            <NavLink
              key={item.href}
              item={item}
              active={isActive(item.href)}
              onClose={onClose}
              badge={
                item.href === "/dashboard/versions" && update ? (
                  <span className="ml-auto size-1.5 rounded-full bg-green-500 text-green-500 jb-live-dot" aria-label="Update available" />
                ) : null
              }
            />
          ))}
        </div>
      </nav>
    </aside>
  );
}

Sidebar.propTypes = {
  onClose: PropTypes.func,
};
