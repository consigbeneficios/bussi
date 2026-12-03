const accountId = () => "1655085979724417";
const phoneId = "1448768214997628";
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

const deskTable = "/rest/v1/bussi_atendimento_11_mensagens";
const statusTable = "/rest/v1/bussi_atendimento_11_status";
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

const portalOrigin = "https://consigbeneficios.github.io";

async function operatorRequest(request: Request): Promise<Response> {
  const headers = {
    "Access-Control-Allow-Origin": portalOrigin,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Cache-Control": "no-store",
  };
  const json = (status: number, body: object) => Response.json(body, {status, headers});
  if (request.method === "OPTIONS") return new Response(null, {status: 204, headers});
  const token = request.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return json(401, {erro:"Entre no BUSSI para consultar o atendimento."});
  const post = (path: string, key: string, data: object, apikey = key) =>
    fetch(env("SUPABASE_URL") + "/rest/v1/rpc/" + path, {
      method:"POST", headers:{Authorization:"Bearer " + key, apikey, "Content-Type":"application/json"},
      body:JSON.stringify(data), redirect:"error",signal:AbortSignal.timeout(8000),
    });
  try {
    const auth = await post("bussi_operador_ativo",token,{},env("SUPABASE_ANON_KEY"));
    if (!auth.ok || await auth.json() !== true) return json(403,{erro:"Acesso administrativo necessário."});
    const data = object(await request.json().catch(() => null));
    const service = env("SUPABASE_SERVICE_ROLE_KEY");
    if (data.action === "atendimento_lista") {
      const offset = data.offset ?? 0;
      if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) return json(400,{erro:"Página inválida."});
      const result = await post("bussi_atendimento_11_conversas_v5",service,{p_busca:cleanText(data.busca,120),p_offset:offset});
      if (!result.ok) return json(503,{erro:"Não foi possível consultar o canal 11."});
      const rows = await result.json();
      return json(200,{conversas:rows.slice(0,50),mais:rows.length>50});
    }
    async function replyWindow(phone: string) {
      const query = new URLSearchParams({telefone:"eq."+phone,direcao:"eq.entrada",select:"ocorrido_em",order:"ocorrido_em.desc",limit:"1"});
      const resp = await fetch(env("SUPABASE_URL")+deskTable+"?"+query,{headers:{apikey:service,Authorization:"Bearer "+service},signal:AbortSignal.timeout(8000)});
      if (!resp.ok) throw Error("Falha ao consultar a janela de atendimento.");
      const [last] = await resp.json();
      return Boolean(last && Date.parse(last.ocorrido_em)>Date.now()-24*60*60*1000);
    }
    const metaToken = env("META_BUSSI_91_ACCESS_TOKEN");
    const graphVersion = env("META_GRAPH_VERSION");
    const sendReady = !!metaToken && /^v\d+\.0$/.test(graphVersion);
    if (data.action === "atendimento_enviar") {
      const phone = cleanText(data.telefone,30), text = cleanText(data.texto,4096), pedido = data.pedido;
      if (!/^[1-9][0-9]{7,14}$/.test(phone) || !text || typeof pedido !== "string" || !uuid.test(pedido) || data.respondendo_id != null) return json(422,{erro:"Mensagem ou conversa inválida."});
      if (!sendReady || !await replyWindow(phone)) return json(409,{erro:"A resposta depende de mensagem recebida nas últimas 24 horas."});
      const claimed = await api(deskTable+"?on_conflict=pedido",service,"POST",
        [{telefone:phone,direcao:"saida",tipo:"text",texto:text,pedido,estado:"reservado"}],
        "resolution=ignore-duplicates,return=representation");
      if (!claimed.ok) return json(503,{erro:"Não foi possível registrar o envio."});
      if (!(await claimed.json()).length) return json(200,{status:"ja_registrado"});
      let id: string | null = null, state = "incerto";
      try {
        const response = await fetch("https://graph.facebook.com/"+graphVersion+"/"+phoneId+"/messages",{
          method:"POST",headers:{Authorization:"Bearer "+metaToken,"Content-Type":"application/json"},
          body:JSON.stringify({messaging_product:"whatsapp",to:phone,type:"text",text:{body:text},biz_opaque_callback_data:pedido}),
          redirect:"error",signal:AbortSignal.timeout(8000),
        });
        const result = await response.json().catch(() => null);
        const candidate = result?.messages?.[0]?.id;
        if (response.ok && typeof candidate === "string" && metaId.test(candidate)) {id=candidate;state="aceito";}
        else if (response.status >= 400 && response.status < 500 && response.status !== 429) state="recusado";
      } catch {}
      const saved = await api(deskTable+"?pedido=eq."+encodeURIComponent(pedido),service,"PATCH",{meta_id:id,estado:state},"return=minimal");
      return saved.ok ? json(200,{status:state}) : json(503,{erro:"Resultado indeterminado. Confira o histórico antes de enviar novamente."});
    }
    if (data.action === "atendimento_historico") {
      const phone = cleanText(data.telefone,30), before = data.antes ?? null;
      if (!/^[1-9][0-9]{7,14}$/.test(phone) || (before !== null && (typeof before !== "number" || !Number.isSafeInteger(before) || before < 1))) return json(422,{erro:"Dados da conversa inválidos."});
      const result = await post("bussi_atendimento_11_historico_v7",service,{p_tel:phone,p_antes:before});
      if (!result.ok) return json(503,{erro:"Não foi possível consultar o histórico do 11."});
      const rows = await result.json();
      return json(200,{mensagens:rows.slice(0,60),mais:rows.length>60,pode_responder:sendReady && await replyWindow(phone)});
    }
    return json(409,{erro:"Ação ainda indisponível no canal 11."});
  } catch {
    return json(503,{erro:"Atendimento do 11 indisponível."});
  }
}

export async function handle(request: Request): Promise<Response> {
  if (request.headers.get("Origin") === portalOrigin && (request.method === "OPTIONS" ||
      (request.method === "POST" && !request.headers.has("X-Hub-Signature-256")))) return operatorRequest(request);
  if (request.method !== "GET" && request.method !== "POST") {
    return new Response(null, {status: 405, headers: {Allow: "GET, POST"}});
  }
  const secret = Deno.env.get("META_BUSSI_91_APP_SECRET");
  if (!secret || !accountId()) return new Response(null, {status: 503});

  if (request.method === "GET") {
    const parameters = new URL(request.url).searchParams;
    const challenge = parameters.get("hub.challenge");
    const digest = await crypto.subtle.digest("SHA-256", encoder.encode("bussi-webhook-consig-11:" + secret));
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
