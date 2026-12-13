import { bufferCredentialForAccount, isSharedBufferCredential } from "./buffer-account-credentials";
import { managedAccount } from "./managed-accounts";
import { NETWORKS, type SocialNetwork } from "./social-validation";
import type { BufferAccountScope, BufferChannelMapping } from "./buffer-directory";

export const BUFFER_MAPPING_COLUMNS = "account_id,network,buffer_channel_id,buffer_organization_id,buffer_service_id";

type DatabaseResult<T> = { data: T | null; error: { message: string } | null };
interface AccountRow {
  name: string;
  networks: string[];
}

interface BufferDestinationDatabase {
  from(table: "accounts"): {
    select(columns: "name,networks"): {
      eq(column: "owner_id", value: string): {
        eq(column: "id", value: string): { maybeSingle(): PromiseLike<DatabaseResult<AccountRow>> };
      };
    };
  };
  from(table: "account_buffer_channels"): {
    select(columns: typeof BUFFER_MAPPING_COLUMNS): {
      eq(column: "owner_id", value: string): PromiseLike<DatabaseResult<BufferChannelMapping[]>>;
    };
  };
}

export function bufferAccountScope(
  accountId: string,
  name: string,
  apiKey: string,
  mappings: readonly BufferChannelMapping[],
  networks: SocialNetwork[],
): BufferAccountScope {
  return { id: accountId, name, mappings, networks, sharedCredential: isSharedBufferCredential(name, apiKey) };
}

export async function loadBufferAccount(supabase: unknown, ownerId: string, accountId: string) {
  const database = supabase as BufferDestinationDatabase;
  const [account, mappings] = await Promise.all([
    database.from("accounts").select("name,networks").eq("owner_id", ownerId).eq("id", accountId).maybeSingle(),
    database.from("account_buffer_channels").select(BUFFER_MAPPING_COLUMNS).eq("owner_id", ownerId),
  ]);
  if (account.error || mappings.error) throw new Error("No se pudo cargar la configuración de Buffer.");
  const managed = account.data && managedAccount(account.data.name);
  if (!managed || !account.data) throw new Error("No se encontró la cuenta de Buffer.");
  const { apiKey } = bufferCredentialForAccount(managed.name);
  const networks = account.data.networks.filter((name): name is SocialNetwork => NETWORKS.includes(name as SocialNetwork));
  return {
    apiKey,
    networks,
    scope: bufferAccountScope(accountId, managed.name, apiKey ?? "", mappings.data ?? [], networks),
  };
}
