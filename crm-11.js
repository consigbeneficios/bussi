"use strict";
const $=id=>document.getElementById(id);
  const base = "https://yzhjtqwpmxhigrijiuze.supabase.co";
  const apikey = "sb_publishable_fimYRn4YWFbiwYiADnrQvg_mACDleaU";

const client=window.supabase.createClient(base,apikey,{auth:{storageKey:"bussi-crm-11-auth",persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
const endpoint="/functions/v1/bussi-whatsapp-consig-11";
async function api(path,body){
 const {data,error}=await client.auth.getSession();
 if(error||!data.session)throw Error("Entre para acessar o Atendimento 11.");
 const response=await fetch(base+path,{method:"POST",headers:{apikey,Authorization:"Bearer "+data.session.access_token,"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store"});
 const result=await response.json();
 if(!response.ok)throw Error(result.erro||result.message||"Consulta indisponível.");
 return result;
}
  function digits(s){return String(s??"").replace(/\D/g,"");}
  function cents(value){
    const raw=String(value??"").trim().replace(/R\$/gi,"").replace(/\s/g,"");
    let x=raw;
    if (x.includes(",") && x.includes(".")) x=x.lastIndexOf(",")>x.lastIndexOf(".")?x.replace(/\./g,"").replace(",","."):x.replace(/,/g,"");
    else if (x.includes(",")) x=x.replace(",",".");
    else if (/^\d{1,3}(\.\d{3})+$/.test(x)) x=x.replace(/\./g,"");
    if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(x))return null;
    const parts=x.split(".");
    const valueCents=Number(parts[0])*100+Number((parts[1]||"").padEnd(2,"0"));
    return Number.isSafeInteger(valueCents)&&valueCents>0?valueCents:null;
  }
function cpfOk(c){if(!/^\d{11}$/.test(c)||/^(\d)\1+$/.test(c))return false;let s=0;for(let i=0;i<9;i++)s+=+c[i]*(10-i);let d=11-(s%11);if(d>=10)d=0;if(d!==+c[9])return false;s=0;for(let i=0;i<10;i++)s+=+c[i]*(11-i);d=11-(s%11);if(d>=10)d=0;return d===+c[10]}
function cnpjOk(c){if(!/^\d{14}$/.test(c)||/^(\d)\1+$/.test(c))return false;const calc=(base,w)=>{let s=0;for(let i=0;i<w.length;i++)s+=+base[i]*w[i];const r=s%11;return r<2?0:11-r};const d1=calc(c,[5,4,3,2,9,8,7,6,5,4,3,2]),d2=calc(c,[6,5,4,3,2,9,8,7,6,5,4,3,2]);return d1===+c[12]&&d2===+c[13]}
  function parseClients11(rows) {
    if (!rows.length || rows.length > 200) throw Error("A planilha precisa conter de 1 a 200 clientes.");
    const phones = new Set(), contracts = new Set();
    return rows.map((row,index) => {
      const nome = String(row["Nome completo"] || row.Nome || row.nome || "").trim();
      const contrato = String(row.Contrato || row.contrato || "").trim();
      const raw = digits(row.Telefone || row.telefone);
      const telefone = /^\d{10,11}$/.test(raw) ? "55"+raw : raw;
      const documento = digits(row["CPF/CNPJ"] || row.cpf || row.CPF || row.CNPJ || row.document);
      const email = String(row["E-mail"] || row.Email || row.email || "").trim().toLowerCase();
      const original_centavos = cents(row["Valor original"] ?? row.parcela_original ?? row.original);
      const invalid = reason => {throw Error("Linha "+(index+2)+": "+reason);};
      if (nome.length < 5 || nome.length > 120 || !nome.includes(" ") || /[\r\n\t]/.test(nome)) invalid("confira o nome completo.");
      if (contrato.length < 3 || contrato.length > 80 || /[\r\n\t]/.test(contrato)) invalid("confira o contrato.");
      if (!/^55\d{10,11}$/.test(telefone)) invalid("telefone inválido.");
      if (!cpfOk(documento) && !cnpjOk(documento)) invalid("CPF/CNPJ inválido.");
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid("e-mail inválido.");
      if (original_centavos === null || original_centavos < 200 || original_centavos > 999999999) invalid("valor original inválido.");
      if (phones.has(telefone) || contracts.has(contrato.toUpperCase())) invalid("telefone ou contrato repetido na planilha.");
      phones.add(telefone);
      contracts.add(contrato.toUpperCase());
      return {nome,contrato,telefone,documento,email,original_centavos};
    });
  }

  function setupImport11(provider) {
    const open = $("importClients11Open"), panel = $("importClients11Panel"), file = $("importClients11File");
    const save = $("importClients11Save"), message = $("importClients11Status");
    let pending = [], busy = false, selection = 0;
    function update() {
      open.hidden = provider.value !== "meta11";
      if (open.hidden) {
        panel.hidden = true;
        open.setAttribute("aria-expanded","false");
      }
      file.disabled = busy;
      save.disabled = busy || !pending.length || open.hidden;
    }
    provider.addEventListener("change",update);
    update();
    open.onclick = () => {
      panel.hidden = !panel.hidden;
      open.setAttribute("aria-expanded",String(!panel.hidden));
      if (!panel.hidden) file.focus();
    };
    file.onchange = async () => {
      const chosen = file.files?.[0], reading = ++selection;
      pending = [];
      message.textContent = "";
      update();
      if (!chosen) return;
      try {
        if (typeof XLSX === "undefined") throw Error("Biblioteca Excel indisponível.");
        if (chosen.size > 8*1024*1024) throw Error("Planilha maior que 8 MB.");
        const book = XLSX.read(await chosen.arrayBuffer(),{type:"array"});
        const sheet = book.Sheets[book.SheetNames[0]];
        if (!sheet) throw Error("Planilha sem aba de clientes.");
        const rows = parseClients11(XLSX.utils.sheet_to_json(sheet,{defval:"",raw:false}));
        if (reading !== selection) return;
        pending = rows;
        message.textContent = rows.length+" cliente(s) validados. Clique em Salvar para gravar no canal 11.";
      } catch (error) {
        if (reading === selection) message.textContent = error.message;
      } finally {
        if (reading === selection) update();
      }
    };
    save.onclick = async () => {
      if (provider.value !== "meta11" || busy || !pending.length) return;
      busy = true;
      update();
      message.textContent = "Salvando no canal 11…";
      try {
        const total = await api("/rest/v1/rpc/bussi_atendimento_11_clientes_importar",{p_clientes:pending});
        if (!Number.isInteger(total) || total !== pending.length) throw Error("Não foi possível confirmar todos os registros.");
        pending = [];
        file.value = "";
        message.textContent = total+" cliente(s) salvos no canal 11.";
      } catch (error) {
        message.textContent = error.code === "23505" ? "Um telefone já está vinculado a outro contrato no canal 11. Confira os dados da planilha." : error.message;
      } finally {
        busy = false;
        update();
      }
    };
  }


const onlyChannel=document.createElement("select");
onlyChannel.add(new Option("Atendimento 11","meta11"));
setupImport11(onlyChannel);
let phone="",rows=[],messages=[],canReply=false,request=0,order=null,sending=false,factor="";
function note(message){$("notice").textContent=message;}
function run(fn){return async event=>{event?.preventDefault();try{await fn();}catch(error){($("app").hidden?$("authStatus"):$("notice")).textContent=error.message;}};}
async function restore(){
 $("retry").hidden=false;
 const {data,error}=await client.auth.getSession();if(error)throw error;
 if(!data.session){$("login").hidden=false;$("authStatus").textContent="";return;}
 const assurance=await client.auth.mfa.getAuthenticatorAssuranceLevel();if(assurance.error)throw assurance.error;
 if(assurance.data.currentLevel!=="aal2"){
 const factors=await client.auth.mfa.listFactors();if(factors.error)throw factors.error;
 factor=factors.data.totp?.[0]?.id;if(!factor)throw Error("Autenticador necessário para esta conta.");
 $("login").hidden=true;$("verify").hidden=false;$("authStatus").textContent="Confirme o acesso.";return;
 }
 await list(false);$("gate").hidden=true;$("app").hidden=false;
}
$("login").onsubmit=run(async()=>{const {error}=await client.auth.signInWithPassword({email:$("email").value.trim(),password:$("password").value});$("password").value="";if(error)throw error;await restore();});
$("verify").onsubmit=run(async()=>{const {error}=await client.auth.mfa.challengeAndVerify({factorId:factor,code:$("code").value.trim()});$("code").value="";if(error)throw error;await restore();});
$("retry").onclick=run(restore);
$("logout").onclick=run(async()=>{const {error}=await client.auth.signOut({scope:"local"});if(error)throw error;location.reload();});
client.auth.onAuthStateChange(event=>{if(event==="SIGNED_OUT"&&!$("app").hidden)location.reload();});
function label(row){return row.nome||row.nome_contato||row.telefone;}
function setChat(open){
 $("list").hidden=open;for(const id of ["contact","history","compose","back"])$(id).hidden=!open;
 $("options").hidden=true;$("importClients11Panel").hidden=true;
}
async function list(more){
 const serial=++request;
 const result=await api(endpoint,{action:"atendimento_lista",busca:$("find").value,offset:more?rows.length:0});if(serial!==request)return;
 rows=more?rows.concat(result.conversas):result.conversas;
 $("rows").replaceChildren(...rows.map(row=>{
 const b=document.createElement("button");b.className="contact row";
 b.innerHTML='<span class="avatar"></span><span class="grow"><b></b><div class="muted"></div></span>';
 b.firstChild.textContent=label(row).slice(0,2).toUpperCase();b.querySelector("b").textContent=label(row);b.querySelector(".muted").textContent=row.texto||row.telefone;
 b.onclick=run(()=>openChat(row));return b;}));
 if(!rows.length)$("rows").textContent="Nenhuma conversa neste canal.";
 $("next").hidden=!result.mais;
}
async function openChat(row){
 phone=row.telefone;messages=[];order=null;$("draft").value="";$("messages").replaceChildren();$("draft").disabled=$("send").disabled=true;
 $("name").textContent=label(row);$("avatar").textContent=label(row).slice(0,2);$("phone").textContent=phone;setChat(true);await history11(false);
}
async function history11(older){
 const serial=++request;const result=await api(endpoint,{action:"atendimento_historico",telefone:phone,antes:older?messages[0]?.id:null});if(serial!==request)return;
 const batch=result.mensagens.slice().reverse();messages=older?batch.concat(messages):batch;
 const pane=$("history"),height=pane.scrollHeight,stick=pane.scrollHeight-pane.clientHeight-pane.scrollTop<60;
 $("messages").replaceChildren(...messages.map(m=>{
 const b=document.createElement("div");b.className=m.direcao==="saida"?"bubble":"bubble incoming";
 const p=document.createElement("p");p.textContent=m.texto;const t=document.createElement("small");t.textContent=[new Date(m.ocorrido_em).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"}),m.estado].filter(Boolean).join(" · ");b.append(p,t);return b;}));
 canReply=result.pode_responder;$("send").disabled=sending||!canReply;$("draft").disabled=!canReply;$("older").hidden=!result.mais;
 if(older)pane.scrollTop+=pane.scrollHeight-height;else if(stick)pane.scrollTop=pane.scrollHeight;
}
$("compose").onsubmit=run(async()=>{
 const text=$("draft").value.trim();if(sending||!canReply||!text)return;
 const dest=phone;if(!order||order.text!==text||order.phone!==dest)order={id:crypto.randomUUID(),phone:dest,text};
 sending=true;$("send").disabled=true;
 try{const result=await api(endpoint,{action:"atendimento_enviar",telefone:dest,texto:text,pedido:order.id});
 if(phone!==dest)return;note("Situação do envio · "+result.status);
 if(result.status==="aceito"){order=null;$("draft").value="";}await history11(false);
 }finally{sending=false;$("send").disabled=!canReply;}
});
$("back").onclick=run(async()=>{phone="";setChat(false);note("");await list(false);});
$("tools").onclick=()=>{$("options").hidden=!$("options").hidden;};
$("refresh").onclick=run(()=>phone?history11(false):list(false));
$("next").onclick=run(()=>list(true));$("older").onclick=run(()=>history11(true));
let debounce;$("find").oninput=()=>{clearTimeout(debounce);debounce=setTimeout(run(()=>list(false)),200);};
$("list").onclick=event=>{const action=event.target.closest("[data-a]")?.dataset.a;if(!action)return;
 if(action==="filter:Todos"){$("find").value="";run(()=>list(false))();return;}
 if(action==="page:contacts"){$("options").hidden=false;$("find").focus();return;}
 note(action==="modal:channels"?"Canal exclusivo · (11) 5343-0399":"Dados desta operação ainda indisponíveis para o canal 11.");
};
run(restore)();
