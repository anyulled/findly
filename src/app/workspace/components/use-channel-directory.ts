import { useEffect, useState } from "react";
import { listBufferChannels } from "../../workspace-actions";
import type { BufferAccountDirectory } from "@/lib/buffer-directory";
import type { Account } from "../workspace-types";

type DirectoryState = { data?: BufferAccountDirectory; error?: string };

export function useChannelDirectory(accounts: Account[], enabled: boolean) {
  const [results, setResults] = useState<Record<string, DirectoryState>>({});
  const [revision, setRevision] = useState(0);
  const ids = enabled ? accounts.filter(a => a.enabled !== false && a.bufferApiKeyConfigured && a.id)
    .map(a => a.id).join(",") : "";

  useEffect(() => {
    if (!ids) return;
    let active = true;
    for (const id of ids.split(",")) {
      void listBufferChannels(id).then(result => {
        if (!active) return;
        const entry = result.success ? { data: result.data } : { error: result.error };
        setResults(previous => ({ ...previous, [id]: entry }));
      }).catch(() => {
        if (active) setResults(previous => ({ ...previous, [id]: { error: "No se pudo consultar Buffer. Vuelve a intentarlo." } }));
      });
    }
    return () => { active = false; };
  }, [ids, revision]);

  function refresh() {
    setResults({});
    setRevision(previous => previous + 1);
  }

  function lookup(account: Account): DirectoryState {
    if (!enabled) return { error: "Demo · sin conexión a Buffer" };
    if (account.enabled === false) return { error: "Cuenta desactivada" };
    if (!account.id || !account.bufferApiKeyConfigured) return { error: "Falta configurar la clave de Buffer de esta cuenta." };
    return results[account.id] ?? {};
  }
  return { lookup, refresh };
}

export type Directory = ReturnType<typeof useChannelDirectory>;
