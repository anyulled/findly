import { UserFacingError } from "./action-result";
import type { SupabaseClientLike } from "./draft-repository";
import type { SocialNetwork } from "./social-validation";

export const BUILT_IN_VOICE = "Friendly, concise, and conversational. Write naturally and avoid sounding promotional.";
export const MAX_NETWORK_PROMPT_LENGTH = 2_000;

export type NetworkPrompts = Partial<Record<SocialNetwork, string>>;

export function resolveNetworkPrompt(
  accountPrompt: string | null | undefined,
  networkPrompt: string | null | undefined,
): { text: string; source: "network" | "account" | "built-in" } {
  const override = networkPrompt?.trim();
  if (override) return { text: override, source: "network" };
  const voice = accountPrompt?.trim();
  if (voice) return { text: voice, source: "account" };
  return { text: BUILT_IN_VOICE, source: "built-in" };
}

export function validateNetworkPrompt(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !value.trim()) {
    throw new UserFacingError("Escribe instrucciones o selecciona la voz de la cuenta.");
  }
  const prompt = value.trim();
  if ([...prompt].length > MAX_NETWORK_PROMPT_LENGTH) {
    throw new UserFacingError("Las instrucciones no pueden superar los 2.000 caracteres.");
  }
  return prompt;
}

export async function fetchNetworkPrompts(
  supabase: unknown,
  ownerId: string,
  accountIds: string[],
): Promise<Map<string, NetworkPrompts>> {
  const prompts = new Map<string, NetworkPrompts>();
  if (accountIds.length === 0) return prompts;
  const { data, error } = await (supabase as SupabaseClientLike)
    .from<{ account_id: string; network: SocialNetwork; prompt: string }[]>("account_network_prompts")
    .select("account_id,network,prompt")
    .eq("owner_id", ownerId)
    .in("account_id", accountIds);
  if (error) throw new Error("Unable to read account network prompts");
  for (const { account_id, network, prompt } of data ?? []) {
    const overrides = prompts.get(account_id) ?? {};
    overrides[network] = prompt;
    prompts.set(account_id, overrides);
  }
  return prompts;
}
