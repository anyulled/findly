import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { RefreshCw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NetworkIcon } from "@/components/ui/network-icon";
import { previewAccountNetworkInstructions } from "@/lib/post-generation-prompt";
import { saveAccountNetworkPrompt, saveBufferChannel, updateAccountVoice } from "../../workspace-actions";
import type { Account, Network } from "../workspace-types";
import { matchesAccount } from "../workspace-types";
import type { SettingsNavigation } from "../settings-navigation";
import type { Directory } from "./use-channel-directory";
import css from "./accounts.module.css";

export interface AccountSettingsProps {
  accountList: Account[];
  setAccountList: React.Dispatch<React.SetStateAction<Account[]>>;
  navigation: SettingsNavigation;
  persistent: boolean;
  directory: Directory;
}

export function AccountSettings(props: AccountSettingsProps) {
  const { accountList, navigation } = props;
  const account = accountList.find(a => (a.id ?? a.name) === navigation.accountKey || a.name === navigation.accountKey)
    ?? (navigation.accountKey ? undefined : accountList[0]);
  const network = navigation.networkKey
    ? account?.networks.find(n => n === navigation.networkKey)
    : account?.networks[0];
  if (!account || !network) return (
    <p role="alert">La cuenta o la red solicitada no está disponible. <Button variant="link" onClick={() => navigation.openSettings("accounts")}>Ver cuentas</Button></p>
  );
  return <Editor key={JSON.stringify([account.id ?? account.name, network])} {...props} account={account} network={network} />;
}

function Editor({ accountList, account, network, persistent, navigation, setAccountList, directory }:
  AccountSettingsProps & { account: Account; network: Network }) {
  const { openSettings, guardRef } = navigation;
  const key = account.id ?? account.name;
  const savedOverride = account.networkPrompts?.[network] ?? null;
  const savedChannel = account.bufferChannels?.[network] ?? "";
  const [voice, setVoice] = useState(account.prompt);
  const [custom, setCustom] = useState(savedOverride !== null);
  const [prompt, setPrompt] = useState(savedOverride ?? account.prompt);
  const [choice, setChoice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const errorBox = useRef<HTMLParagraphElement>(null);
  const override = custom ? prompt.trim() : null;
  const changeVoice = voice.trim() !== account.prompt;
  const changePrompt = override !== savedOverride;
  const { data, error: directoryError } = directory.lookup(account);
  const destination = data?.destinations[network];
  const changeChannel = choice !== null && (choice !== savedChannel || destination?.status === "stale");
  const dirty = changeVoice || changePrompt || changeChannel;
  const preview = previewAccountNetworkInstructions({ ...account, prompt: voice }, network, override);

  useEffect(() => {
    guardRef.current = () => !busy && (!dirty || window.confirm("¿Descartar los cambios sin guardar?"));
    function warn(event: BeforeUnloadEvent) {
      if (dirty || busy) event.preventDefault();
    }
    window.addEventListener("beforeunload", warn);
    return () => {
      guardRef.current = null;
      window.removeEventListener("beforeunload", warn);
    };
  }, [guardRef, dirty, busy]);

  useEffect(() => { if (error) errorBox.current?.focus(); }, [error]);

  function patch(changes: Partial<Account>) {
    setAccountList(all => all.map(item => matchesAccount(item, account) ? { ...item, ...changes } : item));
  }

  function reset() {
    setVoice(account.prompt);
    setCustom(savedOverride !== null);
    setPrompt(savedOverride ?? account.prompt);
    setChoice(null);
    setError("");
    setNotice("");
  }

  async function save() {
    if (busy || !dirty) return;
    if (changeChannel && !destination?.candidates.some(item => item.id === choice)) return setError("Verifica de nuevo el canal antes de guardar.");
    setError("");
    setNotice("");
    if (custom && !override) return setError("Escribe instrucciones o elige la voz de la cuenta.");
    const id = account.id;
    if (persistent && !id) return setError("Vuelve a cargar la cuenta antes de guardar.");
    setBusy(true);
    const saved: string[] = [];
    function fail(message: string) {
      setError(saved.length ? "Ya se guardó " + saved.join(" y ") + ". " + message : message);
    }
    try {
      if (changeVoice) {
        if (persistent && id) {
          const result = await updateAccountVoice(id, voice.trim());
          if (!result.success) return fail(result.error);
        }
        patch({ prompt: voice.trim() });
        saved.push("la voz");
      }
      if (changePrompt) {
        if (persistent && id) {
          const result = await saveAccountNetworkPrompt(id, network, override);
          if (!result.success) return fail(result.error);
        }
        const networkPrompts = { ...account.networkPrompts };
        if (override) networkPrompts[network] = override;
        else delete networkPrompts[network];
        patch({ networkPrompts });
        saved.push("el prompt");
      }
      if (changeChannel && id && persistent) {
        const result = await saveBufferChannel(id, network, choice);
        directory.refresh();
        if (!result.success) return fail(result.error);
        patch({ bufferChannels: { ...account.bufferChannels, [network]: choice } });
        setChoice(null);
      }
      setNotice(persistent ? "Cambios guardados." : "Cambios guardados en este navegador.");
    } catch {
      fail("No se pudo confirmar el último cambio. Comprueba la conexión y vuelve a cargar la página.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={css.editor} aria-label="Configuración de cuenta">
      <div className={css.header}>
        <Image src={account.logo} alt="" width={42} height={42} />
        <label>Cuenta
          <select value={key} disabled={busy} onChange={event => openSettings("accounts", event.target.value)}>
            {accountList.map(item => <option key={item.id ?? item.name} value={item.id ?? item.name}>{item.name}</option>)}
          </select>
        </label>
        <span><Sparkles size={15} aria-hidden /> {account.styleExampleCount} ejemplos aprobados</span>
      </div>
      <fieldset disabled={busy} onChange={() => { setNotice(""); setError(""); }}>
        <label>Voz predeterminada de la cuenta
          <textarea maxLength={2000} rows={2} value={voice} onChange={event => setVoice(event.target.value)} />
        </label>
        <div className={css.networks} role="group" aria-label="Red social">
          {account.networks.map(item => {
            const status = data?.destinations[item]?.status;
            return <button key={item} type="button" aria-pressed={network === item}
              onClick={() => { if (item !== network) openSettings("accounts", key, item); }}>
              <b><NetworkIcon network={item} size={16} /> {item}</b>
              <small>{account.networkPrompts?.[item] ? "Personalizado" : "Heredado"}</small>
              <small>{!persistent ? "Demo" : status === "resolved" ? "Conectado" : directoryError || status ? "Revisar canal" : "Consultando…"}</small>
            </button>;
          })}
        </div>
        <div className={css.channel}>
          <div className={css.row}>
            <h3>Canal de Buffer</h3>
            {persistent && <Button variant="outline" size="sm" onClick={directory.refresh}><RefreshCw size={14} /> Actualizar canales</Button>}
          </div>
          <p role="status">{directoryError ?? destination?.message ?? (destination?.channel
            ? [destination.channel.organizationName, destination.channel.name, destination.channel.type].join(" · ")
            : "Consultando canales…")}</p>
          {destination && <label>Destino de {network}
            <select value={choice ?? (destination.status === "resolved" ? savedChannel : "")}
              onChange={event => setChoice(event.target.value)}>
              <option value="" disabled={Boolean(savedChannel)}>{savedChannel ? "Selecciona un canal verificado" : "Detección automática"}</option>
              {destination.candidates.map(item => <option key={item.id} value={item.id} disabled={item.isDisconnected}>
                {item.organizationName} · {item.name} ({item.type})
              </option>)}
            </select>
          </label>}
        </div>
        <h3>Instrucciones para {network}</h3>
        <div className={css.row}>
          <label><input type="radio" name="voice" checked={!custom} onChange={() => setCustom(false)} /> Usar voz de la cuenta</label>
          <label><input type="radio" name="voice" checked={custom} onChange={() => setCustom(true)} /> Personalizar</label>
        </div>
        {custom && <label>Prompt de sistema para {network}
          <textarea maxLength={2000} rows={5} value={prompt} onChange={event => setPrompt(event.target.value)} />
        </label>}
        <details>
          <summary>Ver instrucciones efectivas</summary>
          <p>Ejemplo de recordatorio en español. La vista previa no utiliza créditos de IA.</p>
          <pre>{preview.system}</pre>
        </details>
        {error && <p tabIndex={-1} ref={errorBox} role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        <div className={css.actions}>
          <Button variant="ghost" disabled={!dirty} onClick={reset}>Cancelar</Button>
          <Button disabled={!dirty} onClick={() => void save()}>{busy ? "Guardando…" : "Guardar cambios"}</Button>
        </div>
      </fieldset>
    </section>
  );
}
