import { useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import type { Network, Post } from "./workspace-types";

export type SettingsSection = "general" | "accounts" | "sources";

export function useSettingsNavigation() {
  const params = useSearchParams();
  const [workspaceTab, setWorkspaceTab] = useState("Calendario");
  const guardRef = useRef<(() => boolean) | null>(null);
  const section = params.get("settings");
  const legacyAccounts = params.get("tab") === "Cuentas";
  const activeSection: SettingsSection = legacyAccounts || section === "accounts"
    ? "accounts" : section === "sources" ? "sources" : "general";
  const tab = section || legacyAccounts ? "Ajustes" : workspaceTab;

  function navigate(next: string, settings?: SettingsSection, account?: string, network?: Network) {
    if (guardRef.current && !guardRef.current()) return;
    const url = new URL(window.location.href);
    for (const key of ["settings", "account", "network", "tab"]) url.searchParams.delete(key);
    if (settings) url.searchParams.set("settings", settings);
    if (account) url.searchParams.set("account", account);
    if (network) url.searchParams.set("network", network);
    window.history.replaceState(null, "", url);
    setWorkspaceTab(next);
  }

  function openSettings(next: SettingsSection, account?: string, network?: Network) {
    navigate("Ajustes", next, account, network);
  }

  function setTab(next: string) {
    if (next === "Cuentas") openSettings("accounts");
    else if (next === "Ajustes") openSettings("general");
    else navigate(next);
  }

  function reviewChannel(post: Post) {
    openSettings("accounts", post.accountId || post.account, post.network);
  }

  return { tab, setTab, reviewChannel, settings: {
    activeSection, openSettings, guardRef, accountKey: params.get("account"), networkKey: params.get("network"),
  } };
}

export type SettingsNavigation = ReturnType<typeof useSettingsNavigation>["settings"];
