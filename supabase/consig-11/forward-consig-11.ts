const consigAccount = "1655085979724417";
const consig11Phone = "1448768214997628";

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : {};
}

function objects(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(object) : [];
}

/** Call after validating the original Meta HMAC and before storing or automating 91 events. */
export async function forwardConsig11(
  payload: unknown,
  raw: ArrayBuffer,
  signature: string,
  supabaseUrl: string,
): Promise<boolean> {
  const data = object(payload);
  const forConsig11 = data.object === "whatsapp_business_account" && objects(data.entry).some(entry =>
    entry.id === consigAccount && objects(entry.changes).some(change =>
      change.field === "messages" && object(object(change.value).metadata).phone_number_id === consig11Phone));
  if (!forConsig11) return true;
  try {
    const response = await fetch(supabaseUrl + "/functions/v1/bussi-whatsapp-consig-11", {
      method: "POST",
      headers: {"Content-Type": "application/json", "X-Hub-Signature-256": signature},
      body: raw,
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
