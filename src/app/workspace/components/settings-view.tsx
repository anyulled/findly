import { AccountSettings, type AccountSettingsProps } from "./account-settings";
import { useChannelDirectory } from "./use-channel-directory";
import css from "./accounts.module.css";
import styles from "../../page.module.css";
import { SourceSettings } from "../../source-settings";
import type { SourceView } from "../../workspace-actions";
import type { Account } from "../workspace-types";
import { Clock, CheckSquare, Zap, Plug } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";

interface SettingsViewProps extends Pick<AccountSettingsProps, "navigation" | "setAccountList"> {
  syncing: boolean;
  mode: "review" | "automatic";
  modeChangePending: boolean;
  modeRecoveryRequired: boolean;
  persistent: boolean;
  bufferApiKeyConfigured: boolean;
  sources: SourceView[];
  accountList: Account[];
  onChangeMode: (mode: "review" | "automatic") => void;
  onReloadToCheckMode: () => void;
  onSourcesChange: (sources: SourceView[]) => void;
  onSyncComplete: () => Promise<void>;
}

export function SettingsView({
  mode,
  modeChangePending,
  modeRecoveryRequired,
  persistent,
  bufferApiKeyConfigured,
  sources,
  accountList,
  onChangeMode,
  onReloadToCheckMode,
  onSourcesChange,
  onSyncComplete,
  syncing,
  navigation,
  setAccountList,
}: SettingsViewProps) {
  const { activeSection, openSettings } = navigation;
  const directory = useChannelDirectory(accountList, persistent && !syncing && activeSection !== "sources");
  const targets = accountList.filter(account => account.enabled !== false).flatMap(account =>
    account.networks.map(network => ({ account, network, status: directory.lookup(account) })));
  const unresolved = targets.filter(({ network, status }) => status.data?.destinations[network]?.status !== "resolved");

  const services = [
    [
      "Supabase",
      "Autenticación y base de datos",
      persistent ? "Configurado" : "Pendiente de configurar",
    ],
    [
      "Buffer",
      "Publicación en redes",
      bufferApiKeyConfigured
        ? "Claves configuradas"
        : "Configura las tres API keys de Buffer",
    ],
    [
      "Groq & OpenAI",
      "Redacción de borradores (con fallback)",
      "Usa GROQ_API_KEY (primario) y OPENAI_API_KEY (fallback)",
    ],
    [
      "Fuentes (Luma / Meetup / Substack)",
      "Detección de eventos y artículos",
      persistent
        ? `${sources.filter((source) => source.enabled).length} fuentes activas`
        : "Configura Supabase para importar",
    ],
  ] as const;

  return (
    <>
      <div className={styles.pageHeading}>
        <div>
          <div className={styles.eyebrow}>PREFERENCIAS DEL ESPACIO</div>
          <h1>Ajustes</h1>
          <p>Controla cómo se preparan y programan tus publicaciones.</p>
        </div>
      </div>

      <Tabs
        value={activeSection}
        onValueChange={val => {
          if (val === "general" || val === "accounts" || val === "sources") openSettings(val);
        }}
      >
        <TabsList className={css.settingsTabs} style={{ margin: "16px 0 24px 0" }}>
          <TabsTrigger value="general">Publicación</TabsTrigger>
          <TabsTrigger value="accounts">Cuentas y redes</TabsTrigger>
          <TabsTrigger value="sources">Fuentes</TabsTrigger>
        </TabsList>

        <TabsContent value="general">
          <div className={styles.settingsLayout}>
            <section className={styles.settingsCard}>
              <div className={styles.settingsTitle}>
                <span className={styles.settingsIcon}>
                  <Clock size={16} aria-hidden="true" />
                </span>
                <div>
                  <h3>Modo de publicación</h3>
                  <p>Elige si revisas los textos antes de que se programen.</p>
                </div>
              </div>
              <div className={styles.modeChoices}>
                <button
                  type="button"
                  className={mode === "review" ? styles.modeChosen : ""}
                  disabled={syncing || modeChangePending || modeRecoveryRequired}
                  aria-pressed={mode === "review"}
                  onClick={() => {
                    onChangeMode("review");
                  }}
                >
                  <span>
                    <CheckSquare size={16} aria-hidden="true" />
                  </span>
                  <b>Revisión</b>
                  <small>
                    Al aprobar, se programa el texto y se guarda como ejemplo de estilo.
                  </small>
                </button>
                <button
                  type="button"
                  className={mode === "automatic" ? styles.modeChosen : ""}
                  disabled={syncing || modeChangePending || modeRecoveryRequired}
                  aria-pressed={mode === "automatic"}
                  onClick={() => {
                    onChangeMode("automatic");
                  }}
                >
                  <span>
                    <Zap size={16} aria-hidden="true" />
                  </span>
                  <b>Automático</b>
                  <small>
                    {persistent
                      ? "Buffer programa los borradores nuevos en cuanto se generan, sin aprobación de estilo."
                      : "En la demo, los textos y cambios se quedan en este navegador y no se envían a Buffer."}
                  </small>
                </button>
              </div>
              {modeChangePending && (
                <p role="status" aria-live="polite">Guardando el modo de publicación…</p>
              )}
              {modeRecoveryRequired && (
                <div role="alert" className={styles.warning}>
                  <p>Esta pestaña pertenece a una versión anterior. El modo confirmado no ha cambiado. Al recargar se perderán los cambios que aún no hayas guardado.</p>
                  <button type="button" className={styles.secondaryButton} onClick={onReloadToCheckMode}>
                    Recargar y comprobar el modo
                  </button>
                </div>
              )}
              {mode === "automatic" && (
                <div className={styles.warning}>
                  {persistent
                    ? "Los borradores nuevos se envían a Buffer al generarse. Si falta la clave o un canal verificado, quedarán marcados como fallidos; los resultados inciertos no se reintentan automáticamente."
                    : "La demo no publica en redes; la opción automática solo se guarda en este navegador."}
                </div>
              )}
            </section>
            <section className={css.readiness}>
              <h3>Destinos de publicación</h3>
              {!persistent ? <p>En la demo puedes configurar la voz de cada red sin publicar en Buffer.</p>
                : syncing ? <p>Actualizando cuentas…</p> : <>
                  <p>{targets.length - unresolved.length} de {targets.length} destinos verificados</p>
                  {unresolved.map(({ account, network, status }) => (
                    <button key={(account.id ?? account.name) + network} onClick={() => openSettings("accounts", account.id ?? account.name, network)}>
                      {account.name} · {network} — {status.error ?? status.data?.destinations[network]?.message ?? "Consultando…"}
                    </button>
                  ))}
                </>}
              <button onClick={() => openSettings("accounts")}>Configurar cuentas y redes →</button>
            </section>
            <section className={styles.settingsCard}>
              <div className={styles.settingsTitle}>
                <span className={styles.settingsIcon}>
                  <Plug size={16} aria-hidden="true" />
                </span>
                <div>
                  <h3>Servicios conectados</h3>
                  <p>Las credenciales se guardan en el entorno del servidor.</p>
                </div>
              </div>
              {services.map(([name, desc, status]) => (
                <div className={styles.serviceRow} key={name}>
                  <div>
                    <b>{name}</b>
                    <small>{desc}</small>
                  </div>
                  <span className={styles.servicePending}>
                    <i /> {status}
                  </span>
                </div>
              ))}
              <div className={styles.cronHint}>
                {persistent
                  ? "El endpoint admite sincronización manual desde Fuentes y llamadas externas autenticadas con CRON_SECRET. Configura cron-job.org para ejecutarlo cada 6 horas."
                  : "La sincronización manual y programada necesita Supabase configurado."}
              </div>
            </section>
          </div>
        </TabsContent>

        <TabsContent value="accounts">
          {syncing ? <p role="status">Actualizando cuentas…</p> : (
            <AccountSettings {...{ accountList, setAccountList, persistent, navigation, directory }} />
          )}
        </TabsContent>

        <TabsContent value="sources">
          <SourceSettings
            accounts={accountList}
            sources={sources}
            persistent={persistent}
            onSourcesChange={onSourcesChange}
            onSyncComplete={onSyncComplete}
          />
        </TabsContent>
      </Tabs>
    </>
  );
}
