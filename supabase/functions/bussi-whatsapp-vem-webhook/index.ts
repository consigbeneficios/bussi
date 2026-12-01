const accountId = () => Deno.env.get("META_BUSSI_VEM_WABA_ID");
const phoneId = "1445504355318109";
const encoder = new TextEncoder();
const mediaLabels: Record<string, string> = {
  image: "Imagem", audio: "Áudio", video: "Vídeo", document: "Documento",
  sticker: "Figurinha", location: "Localização", contacts: "Contato", reaction: "Reação",
};

type JsonObject = Record<string, unknown>;
type InboundRow = {
  telefone: string; contato: string | null; direcao: "entrada"; tipo: string;
  texto: string; meta_id: string; estado: "recebido"; ocorrido_em: string; media_id: string | null;
};

function object(value: unknown): JsonObject {
  return value !== null && typeof value === "object" ? value as JsonObject : {};
}

function objects(value: unknown): JsonObject[] {
  return Array.isArray(value) ? value.map(object) : [];
}

function cleanText(value: unknown, limit: number): string {
  return typeof value === "string"
    ? Array.from(value.replaceAll("\u0000", "").trim()).slice(0, limit).join("") : "";
}

function phoneEvents(event: unknown): JsonObject[] {
  const payload = object(event);
  if (payload.object !== "whatsapp_business_account") return [];
  return objects(payload.entry).filter(account => Boolean(accountId()) && account.id === accountId())
    .flatMap(account => objects(account.changes))
    .filter(change => change.field === "messages" && object(object(change.value).metadata).phone_number_id === phoneId)
    .map(change => object(change.value));
}

function inboxRows(event: unknown): InboundRow[] {
  const received: InboundRow[] = [];
  for (const value of phoneEvents(event)) {
    const contacts = new Map(objects(value.contacts).map(contact => [contact.wa_id, object(contact.profile).name]));
    for (const message of objects(value.messages)) {
      const {from, id, timestamp} = message;
      if (typeof from !== "string" || !/^[1-9][0-9]{7,14}$/.test(from) ||
          typeof id !== "string" || !/^[A-Za-z0-9_.=+/-]{1,256}$/.test(id) ||
          typeof timestamp !== "string" || !/^\d{10}$/.test(timestamp)) continue;
      const milliseconds = Number(timestamp) * 1000;
      if (milliseconds > Date.now() + 60_000) continue;
      const kind = cleanText(message.type, 30) || "outro";
      if (kind === "reaction" || kind === "system" || kind === "unsupported") continue;
      const interactive = object(message.interactive);
      const candidate = kind === "text" ? object(message.text).body
        : kind === "button" ? object(message.button).text
        : kind === "interactive" ? object(interactive.button_reply).title ?? object(interactive.list_reply).title
        : object(message[kind]).caption;
      const fallback = Object.hasOwn(mediaLabels, kind) ? mediaLabels[kind] : "Mensagem recebida";
      const media = kind === "image" ? object(message.image).id : null;
      const mediaId = typeof media === "string" && /^\d{1,30}$/.test(media) ? media : null;
      received.push({
        telefone: from, contato: cleanText(contacts.get(from), 120) || null,
        direcao: "entrada", tipo: kind, texto: cleanText(candidate, 4096) || fallback,
        meta_id: id, estado: "recebido", ocorrido_em: new Date(milliseconds).toISOString(), media_id:mediaId,
      });
    }
  }
  return received;
}

const deskTable = "/rest/v1/bussi_atendimento_vem_mensagens";
const statusTable = "/rest/v1/bussi_atendimento_vem_status";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const metaId = /^[A-Za-z0-9_.=+/-]{1,256}$/;
const env = (name: string) => Deno.env.get(name) || "";

function api(path: string, token: string, method: string, body: unknown, prefer: string) {
  return fetch(env("SUPABASE_URL") + path, {
    method,
    headers: {apikey:token, Authorization:"Bearer " + token, "Content-Type":"application/json", Prefer:prefer},
    body: JSON.stringify(body),
    redirect:"error",
    signal:AbortSignal.timeout(8000),
  });
}

function statusRows(payload: unknown) {
  return phoneEvents(payload).flatMap(value => objects(value.statuses)).flatMap(event => {
    const {id, status, timestamp, biz_opaque_callback_data: tracking} = event;
    if (typeof id !== "string" || !metaId.test(id) || typeof status !== "string" ||
        !["sent", "delivered", "read", "failed"].includes(status)) return [];
    const seconds = typeof timestamp === "string" && /^\d{10}$/.test(timestamp) ? Number(timestamp) : 0;
    const occurred = seconds && seconds*1000 <= Date.now()+60000 ? new Date(seconds*1000).toISOString() : null;
    const code = status === "failed" ? objects(event.errors).find(item => typeof item.code === "number" && Number.isInteger(item.code))?.code : null;
    return [{meta_id:id, estado:status, pedido: typeof tracking === "string" && uuid.test(tracking) ? tracking : null,
      ocorrido_em:occurred, codigo_erro:typeof code === "number" && code > 0 && code <= 2147483647 ? code : null}];
  });
}

export async function handle(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") {
    return new Response(null, {status: 405, headers: {Allow: "GET, POST"}});
  }
  const secret = Deno.env.get("META_BUSSI_VEM_APP_SECRET");
  if (!secret || !accountId()) return new Response(null, {status: 503});

  if (request.method === "GET") {
    const parameters = new URL(request.url).searchParams;
    const challenge = parameters.get("hub.challenge");
    const digest = await crypto.subtle.digest("SHA-256", encoder.encode("bussi-webhook-vem:" + secret));
    const expected = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
    return parameters.get("hub.mode") === "subscribe" && parameters.get("hub.verify_token") === expected && challenge
      ? new Response(challenge) : new Response(null, {status: 403});
  }

  const signature = request.headers.get("X-Hub-Signature-256");
  if (!signature || !/^sha256=[0-9a-f]{64}$/.test(signature)) return new Response(null, {status: 403});
  const raw = await request.arrayBuffer();
  const signatureBytes = Uint8Array.from(signature.slice(7).match(/../g)!, value => parseInt(value, 16));
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), {name: "HMAC", hash: "SHA-256"}, false, ["verify"]);
  if (!await crypto.subtle.verify("HMAC", key, signatureBytes, raw)) return new Response(null, {status: 403});

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return new Response(null, {status: 400});
  }
  const messages = inboxRows(payload);
  const statuses = statusRows(payload);
  const service = env("SUPABASE_SERVICE_ROLE_KEY");
  const inserts = [];
  if (messages.length) inserts.push([deskTable + "?on_conflict=meta_id", messages] as const);
  if (statuses.length) inserts.push([statusTable + "?on_conflict=meta_id,estado", statuses] as const);
  try {
    const saved = await Promise.all(inserts.map(([path, rows]) =>
      api(path, service, "POST", rows, "resolution=ignore-duplicates,return=minimal")));
    if (saved.every(response => response.ok)) return new Response(null, {status:200});
  } catch {
    // O erro faz a Meta reenviar o evento assinado. As duas tabelas ignoram duplicatas.
  }
  return new Response(null, {status:503});
}

if (import.meta.main) Deno.serve(handle);
