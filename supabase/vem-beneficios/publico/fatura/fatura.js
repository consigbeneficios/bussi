"use strict";
const el = id => document.getElementById(id);
const token = location.hash.slice(1);
const pathNumber = location.pathname.match(/^\/fatura\/(\d{1,16})\/?$/)?.[1];
const numero = pathNumber ? String(Number(pathNumber)) : new URLSearchParams(location.search).get("fatura");
const validLink = /^[0-9a-f]{64}$/.test(token) && /^\d{1,16}$/.test(numero || "");
const money = c => (c / 100).toLocaleString("pt-BR", {style:"currency", currency:"BRL"});
const date = v => new Date(v).toLocaleString("pt-BR", {timeZone:"America/Sao_Paulo"});
const states = {
  aberta:"Gere o QR Code ou copie o código Pix para pagar no aplicativo do seu banco.",
  processando:"A Nitro ainda não confirmou a emissão do Pix. Você pode acompanhar a situação por aqui.",
  pendente:"Aguardando pagamento", pago:"Pagamento confirmado", expirada:"Fatura expirada",
  reembolsado:"Pagamento reembolsado", cancelado:"Pagamento cancelado"
};
let invoice, timer, busy = false;
function clearPix() {
  el("pix").hidden = true;
  el("pixCode").value = "";
  el("qr").removeAttribute("src");
  el("qr").hidden = true;
}
function show(f) {
  invoice = f;
  const number = String(f.numero).padStart(4,"0");
  const percent = f.original ? ((f.original-f.valor)*100/f.original).toLocaleString("pt-BR",{maximumFractionDigits:2}) : "0";
  el("intro").hidden = true;
  el("invoice").hidden = false;
  el("number").textContent = "Fatura n.º " + number;
  el("description").textContent = f.descricao;
  el("original").textContent = money(f.original);
  el("discount").textContent = money(f.original-f.valor);
  el("discountLabel").textContent = "Desconto de " + percent + "%";
  el("badge").textContent = percent + "% de desconto aplicado";
  document.querySelectorAll("[data-value=total]").forEach(n => n.textContent = money(f.valor));
  el("valid").textContent = "Vencimento em " + new Date(Date.parse(f.vence)-1000).toLocaleDateString("pt-BR",{timeZone:"America/Sao_Paulo"});
  el("payTitle").textContent = ["aberta","pendente"].includes(f.situacao) ? "Pagar com Pix" : f.situacao === "pago" ? "Comprovante de pagamento" : "Situação do Pix";
  el("status").textContent = f.falhaProvedor ? "A Nitro retornou um erro ao emitir o Pix. O QR Code ainda está indisponível." : states[f.situacao] || "Em análise";
  el("pay").hidden = f.situacao !== "aberta";
  el("pay").textContent = "Gerar Pix de " + money(f.valor);
  el("confirmed").hidden = f.situacao !== "pago" || !f.confirmado;
  el("confirmed").textContent = f.confirmado ? "Verificado com a Nitro em " + date(f.confirmado) + " (Brasília)." : "";
  const receipt = el("receipt");
  receipt.hidden = f.situacao !== "pago" || !f.confirmado;
  if (receipt.hidden) receipt.removeAttribute("href");
  else receipt.href = "/fatura/comprovante.html#numero=" + encodeURIComponent(numero) + "&token=" + encodeURIComponent(token);
  clearPix();
  if (f.situacao === "pendente" && f.pix) {
    el("pix").hidden = false;
    el("pixCode").value = f.pix;
    if (f.qr) { el("qr").src = "data:image/png;base64," + f.qr; el("qr").hidden = false; }
  }
}
function poll() {
  clearTimeout(timer);
  if (invoice && ["processando","pendente"].includes(invoice.situacao) && !document.hidden) timer = setTimeout(() => request("consultar"),40000);
}
async function request(acao, extra = {}) {
  if (busy) return;
  busy = true;
  el("refresh").disabled = el("pay").disabled = el("retry").disabled = true;
  try {
    const response = await fetch("/fatura/api/fatura", {
      method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({token,numero,acao,...extra}),
      cache:"no-store", redirect:"error", signal:AbortSignal.timeout(40000)
    });
    const f = await response.json();
    if (!response.ok) {
      if ([403,404,410].includes(response.status)) { invoice = null; }
      if (f.fatura) show(f.fatura);
      throw new Error(f.erro || "Não foi possível atualizar a situação.");
    }
    show(f);
    el("feedback").textContent = "";
  } catch (error) {
    clearPix();
    const message = error.name === "TypeError" || error.name === "TimeoutError" ? "A consulta não terminou. Atualize a situação para conferir o Pix." : error.message;
    if (invoice) {
      el("feedback").textContent = invoice.falhaProvedor && message === "A Nitro retornou um erro ao emitir o Pix." ? "" : message;
      if (acao === "aceitar") { el("pay").hidden = true; }
    } else {
      el("invoice").hidden = true; el("intro").hidden = false; el("notice").textContent = message; el("retry").hidden = false;
    }
  } finally {
    busy = false;
    el("refresh").disabled = el("pay").disabled = el("retry").disabled = false;
    poll();
  }
}
el("retry").onclick = el("refresh").onclick = () => request("consultar");
el("pay").onclick = () => request("aceitar",{aceito:true});
el("toggleDetails").onclick = () => {
  const hidden = el("detailsBlock").hidden = !el("detailsBlock").hidden;
  el("toggleDetails").setAttribute("aria-expanded", String(!hidden));
  el("toggleDetails").classList.toggle("collapsed",hidden);
  el("toggleDetails").querySelector("span").textContent = hidden ? "Mostrar mais" : "Mostrar menos";
};
el("copy").onclick = async () => {
  try { await navigator.clipboard.writeText(el("pixCode").value); el("feedback").textContent = "Código Pix copiado."; }
  catch { el("pixCode").select(); el("feedback").textContent = "Selecione e copie o código Pix."; }
};
el("downloadCharge").onclick = async () => {
  try { const pdf = await import("/documento.js"); await pdf.baixar(invoice,el("invoice").querySelector(".company-logo").src); }
  catch { el("feedback").textContent = "Não foi possível baixar o PDF."; }
};
if (validLink) { el("notice").textContent = "Carregando fatura…"; request("consultar"); }
document.addEventListener("visibilitychange",() => { if (validLink && !document.hidden) request("consultar"); });
