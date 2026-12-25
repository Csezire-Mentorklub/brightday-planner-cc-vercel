// Each user's encrypted connection handle for a connected service. Server only:
// the browser can never read this table.
import { decryptConnectionKey, encryptConnectionKey } from "@/lib/connectionKeyCrypto.server";

/**
 * The stored key, or null when it cannot be used here: encrypted with another secret, or
 * a handle of Lovable's connector gateway (`lovack_…`) saved before the move to the app's
 * own Google OAuth client. Such a user has to connect again.
 */
function usableKey(ciphertext: string): string | null {
  try {
    const key = decryptConnectionKey(ciphertext);
    return key.startsWith("lovack_") ? null : key;
  } catch {
    return null;
  }
}

export async function saveConnectionKeyForUser(
  userId: string,
  connectorId: string,
  connectionAPIKey: string,
) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin.from("app_user_connections").upsert(
    {
      user_id: userId,
      connector_id: connectorId,
      connection_key_ciphertext: encryptConnectionKey(connectionAPIKey),
      reconnect_required: false,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,connector_id" },
  );
  if (error) throw error;
}

export async function getConnectionKeyForUser(userId: string, connectorId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("app_user_connections")
    .select("connection_key_ciphertext")
    .eq("user_id", userId)
    .eq("connector_id", connectorId)
    .maybeSingle();
  if (error) throw error;
  return data ? usableKey(data.connection_key_ciphertext) : null;
}

/** The stored handle and whether the user has to renew their access first. */
export async function getConnectionForUser(userId: string, connectorId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("app_user_connections")
    .select("connection_key_ciphertext, reconnect_required")
    .eq("user_id", userId)
    .eq("connector_id", connectorId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const key = usableKey(data.connection_key_ciphertext);
  return key
    ? { key, reconnectRequired: data.reconnect_required }
    : { key: null, reconnectRequired: true };
}

/** Remembers that this user's access must be renewed; cleared when they reconnect. */
export async function markReconnectRequired(userId: string, connectorId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin
    .from("app_user_connections")
    .update({ reconnect_required: true })
    .eq("user_id", userId)
    .eq("connector_id", connectorId);
  if (error) throw error;
}

export async function deleteConnectionKeyForUser(userId: string, connectorId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { error } = await supabaseAdmin
    .from("app_user_connections")
    .delete()
    .eq("user_id", userId)
    .eq("connector_id", connectorId);
  if (error) throw error;
}
