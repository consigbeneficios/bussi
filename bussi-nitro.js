"use strict";
(() => {
  const base = "https://yzhjtqwpmxhigrijiuze.supabase.co";
  const apikey = "sb_publishable_fimYRn4YWFbiwYiADnrQvg_mACDleaU";
  const $ = id => document.getElementById(id);
  const brl = n => Number(n).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
  // O cliente Supabase preserva a sessão MFA AAL2 e renova os tokens válidos.
  // Nunca gravar senhas, códigos TOTP ou tokens em backups do CRM.
  const auth = window.supabase.createClient(base,apikey,{
    auth:{storageKey:"bussi-finance-session-v1",persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}
  });
  let jwt = null, factor = null, busy = false, requestId = null, lastLink = "", before = null;
  let cloudReady = false, cloudBusy = false, cloudTimer = null, cloudRestore = false, cloudSignature = "", cloudLastId = null;
  // O acesso ao portal e ao financeiro depende da MESMA sessão Supabase + MFA.
  const gate=$("authGate"),accessPanel=$("nitroAccess");
  if(gate&&accessPanel){gate.replaceChildren(accessPanel);gate.style.display="grid";gate.style.padding="24px";accessPanel.style.maxWidth="680px";accessPanel.style.margin="0 auto";}
  const status = message => { $("nitroIssueStatus").textContent = message; };
  function resetRequest(){requestId=null;lastLink="";$("nitroGenerated").hidden=true;$("printInvoice").disabled=true;}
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
  async function api(path,payload,method="POST"){
    const {data:{session},error:sessionError}=await auth.auth.getSession();
    if(sessionError||!session?.access_token)throw Error("Sua sessão BUSSI expirou. Entre novamente para sincronizar.");
    jwt=session.access_token;
    const headers={apikey,"Content-Type":"application/json",Authorization:"Bearer "+jwt};
    if(method==="POST" && path.startsWith("/rest/v1/bussi_portal_arquivos"))headers.Prefer="return=representation";
    const response=await fetch(base+path,{method,headers,body:payload===undefined?undefined:JSON.stringify(payload),cache:"no-store",redirect:"error",signal:AbortSignal.timeout(30000)});
    const data=await response.json().catch(()=>null);
    if(!response.ok)throw Object.assign(new Error(data?.message||data?.erro||(response.status===401||response.status===403?"Acesso negado. Verifique sua sessão BUSSI.":"Operação indisponível.")),{status:response.status,code:data?.code});
    return data;
  }


  function parseClients11(rows) {
    if (!rows.length || rows.length > 200) throw Error("A planilha precisa conter de 1 a 200 clientes.");
    const phones = new Set(), contracts = new Set();
    return rows.map((row,index) => {
      const nome = String(row["Nome completo"] || row.Nome || row.nome || "").trim();
      const contrato = String(row.Contrato || row.contrato || "").trim();
      const raw = digits(row.Telefone || row.telefone);
      const telefone = /^\d{10,11}$/.test(raw) ? "55"+raw : raw;
      const documento = digits(row["CPF/CNPJ"] || row.CPF || row.CNPJ || row.document);
      const email = String(row["E-mail"] || row.Email || row.email || "").trim().toLowerCase();
      const original_centavos = cents(row["Valor original"] ?? row.original);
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

  $("bussiV11Conversations").onclick = () => {
    if (!$("importClients11Panel").hidden) $("importClients11Open").click();
    $("bussiDeskBack").click();
  };
  $("bussiV11Import").onclick = () => {$("bussiDeskBack").click();$("importClients11Open").click();};
  $("bussiV11Refresh").onclick = () => $("bussiDeskRefresh").click();
  $("bussiV11SignOut").onclick = () => $("nitroLogout").click();
  const app11 = document.documentElement.classList.contains("bussi-v11-route");
  $("bussiV11Back").onclick = () => $("bussiDeskBack").click();
  const deskProvider = $("bussiDeskProvider");
  if (deskProvider) {
    setupImport11(deskProvider);
    window.BussiDesk?.setConnection(body => {
      const endpoint = ({meta91:"bussi-whatsapp-91",meta11:"bussi-whatsapp-consig-11",novus:"bussi-whatsapp"})[deskProvider.value];
      if (!endpoint) throw Error("Canal de atendimento inválido.");
      return api("/functions/v1/" + endpoint, body);
    });
    deskProvider.value = app11 ? "meta11" : "meta91";
    deskProvider.dispatchEvent(new Event("change"));
  }
  window.BussiClientStages?.setFixturesLoader(() => api("/functions/v1/bussi-whatsapp",{action:"clientes_teste"}));
  window.BussiClientStages?.setLoader(() => api("/functions/v1/bussi-whatsapp", {action:"etapas_clientes"}));
  const novusCheck = $("checkNovus");
  if (novusCheck) novusCheck.onclick = async () => {
    const result = $("novusStatus");
    novusCheck.disabled = true;
    result.textContent = "Verificando a conexão com o Novus…";
    try {
      await api("/functions/v1/bussi-whatsapp", {action:"novus_status"});
      result.textContent = "Conta Novus autenticada.";
    } catch (error) {
      result.textContent = error.message;
    } finally {
      novusCheck.disabled = false;
    }
  };

  const syncNovus = $("syncNovusClients");
  const novusQueueKey = "bussi.novus.pending.v1";
  let novusQueueRunning = false;
  const pendingNovus = () => JSON.parse(localStorage.getItem(novusQueueKey) || "[]");
  const saveNovusQueue = queue => localStorage.setItem(novusQueueKey, JSON.stringify(queue));
  const syncNovusContact = contact => api("/functions/v1/bussi-whatsapp", {action:"novus_sincronizar_contato", ...contact});

  async function flushNovusQueue() {
    if (novusQueueRunning || syncNovus?.disabled) return;
    const queue = pendingNovus();
    if (!queue.length) return;
    novusQueueRunning = true;
    const result = $("novusStatus");
    if (syncNovus) syncNovus.disabled = true;
    try {
      for (const {id, ...contact} of queue) {
        result.textContent = "Sincronizando alterações de cadastro com o Novus…";
        const {status} = await syncNovusContact(contact);
        if (!["criado","atualizado","existente"].includes(status)) throw Error("Resposta inesperada do Novus.");
        saveNovusQueue(pendingNovus().filter(entry => entry.id !== id));
      }
      const remaining = pendingNovus().length;
      result.textContent = remaining ? remaining + " alteração(ões) aguardando sincronização." : "Alterações de cadastro sincronizadas.";
      if (remaining) setTimeout(flushNovusQueue, 0);
    } catch (error) {
      result.textContent = pendingNovus().length + " alteração(ões) pendente(s). " + error.message;
    } finally {
      novusQueueRunning = false;
      if (syncNovus) syncNovus.disabled = false;
    }
  }

  window.addEventListener("bussi:client-saved", ({detail:{client,previous}}) => {
    if (seededFake(client) || isCampaignTestClient(client)) return;
    const telefone = clientNovusPhone(client.phone);
    const oldPhone = clientNovusPhone(previous?.phone);
    if (previous?.name === client.name && oldPhone === telefone) return;
    const queue = pendingNovus();
    queue.push({id:crypto.randomUUID(), nome:client.name, telefone,
      telefone_anterior:/^55\d{10,11}$/.test(oldPhone) ? oldPhone : telefone});
    saveNovusQueue(queue);
    void flushNovusQueue();
  });
  window.addEventListener("online", flushNovusQueue);
  window.addEventListener("focus", flushNovusQueue);
  auth.auth.onAuthStateChange((_event, session) => { if (session) setTimeout(flushNovusQueue, 0); });

  if (syncNovus) syncNovus.onclick = async () => {
    await flushNovusQueue();
    if (pendingNovus().length) return;
    const result = $("novusStatus");
    const records = new Map();
    let skipped = 0;
    for (const client of clients) {
      if (seededFake(client) || isCampaignTestClient(client)) continue;
      const raw = digits(client.phone);
      const telefone = raw.length === 10 || raw.length === 11 ? "55" + raw : raw;
      const nome = String(client.name ?? "").trim();
      if (!/^55\d{10,11}$/.test(telefone) || !/^[^\r\n\t]{2,120}$/.test(nome)) {
        skipped++;
        continue;
      }
      if (records.has(telefone)) {
        records.set(telefone, null);
        continue;
      }
      records.set(telefone, {telefone, nome});
    }
    const contacts = [...records.values()].filter(Boolean);
    skipped += records.size - contacts.length;
    if (!contacts.length) {
      result.textContent = "Nenhum contato com nome e telefone únicos está disponível para sincronizar.";
      return;
    }
    syncNovus.disabled = true;
    novusCheck.disabled = true;
    let created = 0, existing = 0, updated = 0;
    try {
      for (const [index, contact] of contacts.entries()) {
        result.textContent = "Sincronizando " + (index + 1) + " de " + contacts.length + " contatos…";
        const {status} = await syncNovusContact(contact);
        if (status === "criado") created++;
        else if (status === "atualizado") updated++;
        else if (status === "existente") existing++;
        else throw Error("O Novus retornou uma situação inesperada.");
      }
      result.textContent = "Novos: " + created + " · Atualizados: " + updated + " · Já existentes: " + existing + " · Para revisar: " + skipped;
    } catch (error) {
      result.textContent = "Interrompida após " + (created + updated + existing) + " de " + contacts.length + " contatos. " + error.message;
    } finally {
      syncNovus.disabled = false;
      novusCheck.disabled = false;
      if (pendingNovus().length) void flushNovusQueue();
    }
  };

  const campaignStatus = $("whatsappCampaignStatus");
  const campaignCheck = $("checkWhatsApp");

  function campaignRecipients() {
    const numbers = new Map();
    for (const client of clients) {
      if (window.BussiClientStages?.isTestRecord(client)) continue;
      const raw = digits(client.phone);
      const telefone = raw.length === 10 || raw.length === 11 ? "55" + raw : raw;
      if (!/^55\d{10,11}$/.test(telefone)) continue;
      if (!numbers.has(telefone)) numbers.set(telefone, []);
      numbers.get(telefone).push(client);
    }
    const eligible = [];
    for (const [telefone, records] of numbers) {
      if (records.length !== 1) continue;
      const client = records[0];
      const nome = String(client.name ?? "").trim();
      const original = Math.round(Number(client.original) * 100);
      const desconto = Math.round(Number(client.final) * 100);
      const contrato = String(client.contract ?? "").trim();
      const email = String(client.email ?? "").trim().toLowerCase();
      const documento = digits(client.document);
      if (nome.length < 5 || !nome.includes(" ") || contrato.length < 3 || contrato.length > 80 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
          !((documento.length === 11 && cpfOk(documento)) || (documento.length === 14 && cnpjOk(documento)))) continue;
      if (!/^[^\r\n\t]{2,120}$/.test(nome) || !Number.isInteger(original) || original < 200 ||
          original > 999999999 || desconto <= 0 || desconto !== Math.ceil(original / 2)) continue;
      eligible.push({telefone, nome, original, desconto, contrato, email, documento});
    }
    return eligible;
  }

  async function withCampaign(action) {
    campaignCheck.disabled = true;
    try { await action(); }
    catch (error) { campaignStatus.textContent = error.message; }
    finally { campaignCheck.disabled = false; }
  }

  campaignCheck.onclick = () => void withCampaign(async () => {
    await api("/functions/v1/bussi-whatsapp", {action: "status"});
    campaignStatus.textContent = "Modelos aprovados. Cadastros elegíveis neste painel: " + campaignRecipients().length + ".";
  });

  const recipientSelect = $("blackFridayRecipient");
  const flowRefresh = $("refreshWhatsAppFlow");
  const flowStatus = $("whatsappFlowStatus");
  const flowRows = $("whatsappFlowRows");
  const flowPrevious = $("whatsappFlowPrevious"), flowNext = $("whatsappFlowNext");
  let flowOffset = 0, flowBusy = false;

  const prepareNovus = $("prepareNovusOffer");
  if (prepareNovus) prepareNovus.onclick = async () => {
    const selected = campaignRecipients().find(({telefone}) => telefone === recipientSelect.value);
    if (!selected) {
      campaignStatus.textContent = "Selecione um cliente com cadastro completo.";
      return;
    }
    if (!window.confirm("Confirma que o cliente autorizou o contato desta campanha pelo WhatsApp? A preparação não envia mensagem.")) return;
    prepareNovus.disabled = true;
    try {
      const result = await api("/functions/v1/bussi-whatsapp", {
        action:"novus_preparar_oferta", consentimento:true, ...selected,
      });
      campaignStatus.textContent = result.status === "ja_preparada"
        ? "Já existe uma oferta para este cliente no Novus."
        : "Oferta preparada para o Novus. Nenhuma mensagem enviada.";
    } catch (error) {
      campaignStatus.textContent = error.message;
    } finally {
      prepareNovus.disabled = false;
    }
  };

  const januaryRecipient = $("januaryRecipient");
  const januaryStatus = $("januaryStatus");
  const januarySend = $("sendJanuaryOffer");
  let updateJanuaryRecipients = () => {};
  if (januaryRecipient && januaryStatus && januarySend) {
    const januaryApi = (action, payload = {}) => api("/functions/v1/bussi-whatsapp-91", {action, ...payload});
    const filter = $("januaryFilter"), selection = $("januarySelection");
    const moveToCalls = $("januaryMoveToCalls"), removeFromCalls = $("januaryRemoveFromCalls");
    const picked = new Set();
    const callsKey = "bussi.janeiro2027.ligacoes";
    let calls = new Set(), available = [], sendingBatch = false;
    try {
      const saved = JSON.parse(localStorage.getItem(callsKey) || "[]");
      if (Array.isArray(saved)) calls = new Set(saved.filter(phone => typeof phone === "string" && /^55\d{10,11}$/.test(phone)));
    } catch {}

    function paintJanuarySelection() {
      const selected = available.filter(client => picked.has(client.telefone));
      januaryRecipient.replaceChildren(new Option("Selecione um contrato",""));
      for (const client of available) {
        if (picked.has(client.telefone)) continue;
        const inCalls = calls.has(client.telefone);
        if ((filter.value === "calls" && !inCalls) || (filter.value === "other" && inCalls)) continue;
        januaryRecipient.add(new Option(client.nome+" — Contrato "+client.contrato,client.telefone));
      }
      selection.replaceChildren();
      for (const client of selected) {
        const row = document.createElement("li");
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "btn ghost";
        remove.textContent = "Remover";
        remove.setAttribute("aria-label","Remover contrato "+client.contrato+" da seleção");
        remove.disabled = sendingBatch;
        remove.onclick = () => { picked.delete(client.telefone); paintJanuarySelection(); };
        row.append(client.nome+" — Contrato "+client.contrato+(calls.has(client.telefone) ? " · Ligações" : "")+" ",remove);
        selection.append(row);
      }
      $("januarySelectionCount").textContent = selected.length+" de 5 selecionados";
      januaryRecipient.disabled = sendingBatch || selected.length >= 5 || januaryRecipient.options.length === 1;
      filter.disabled = sendingBatch;
      januarySend.disabled = sendingBatch || !selected.length;
      moveToCalls.disabled = sendingBatch || !selected.some(client => !calls.has(client.telefone));
      removeFromCalls.disabled = sendingBatch || !selected.some(client => calls.has(client.telefone));
    }

    updateJanuaryRecipients = recipients => {
      available = recipients;
      const phones = new Set(available.map(client => client.telefone));
      for (const phone of picked) if (!phones.has(phone)) picked.delete(phone);
      paintJanuarySelection();
    };

    function updateCallQueue(add) {
      const next = new Set(calls);
      for (const phone of picked) {
        if (add) next.add(phone);
        else next.delete(phone);
      }
      try { localStorage.setItem(callsKey,JSON.stringify([...next])); }
      catch { januaryStatus.textContent = "Não foi possível salvar Ligações neste navegador."; return; }
      calls = next;
      window.dispatchEvent(new Event("bussi:january-calls"));
      picked.clear();
      filter.value = add ? "calls" : "all";
      paintJanuarySelection();
      januaryStatus.textContent = add ? "Contratos movidos para Ligações." : "Contratos retirados de Ligações.";
    }

    moveToCalls.onclick = () => updateCallQueue(true);
    removeFromCalls.onclick = () => updateCallQueue(false);
    filter.onchange = paintJanuarySelection;
    const januaryModels = $("checkJanuaryModels");
    const januaryRefresh = $("refreshJanuaryFlow");
    const januaryRows = $("januaryRows");
    const statusLabels = {
      reservado:"Reservado", aceito:"Aceito pela Meta", recusado:"Recusado pela Meta", incerto:"A confirmar",
      sent:"Enviado", delivered:"Entregue", read:"Lido", failed:"Falha na entrega",
    };

    function flowStatusLabel(states) {
      const state = ["read", "delivered", "failed", "sent"].find(value => states.includes(value)) || states[0];
      return statusLabels[state] || "—";
    }

    async function refreshJanuaryFlow() {
      const {entregas} = await januaryApi("janeiro_acompanhar");
      januaryRows.replaceChildren();
      for (const row of entregas) {
        const tr = januaryRows.insertRow();
        for (const text of [
          row.nome + " · " + row.telefone,
          flowStatusLabel(row.oferta), flowStatusLabel(row.confirmacao),
          row.fatura ? "Link habilitado" : "—", row.atendimento ? "Solicitado" : "—",
        ]) tr.insertCell().textContent = text;
      }
      return entregas.length;
    }

    async function januaryAction(button, action) {
      button.disabled = true;
      januaryStatus.textContent = "Aguarde…";
      try { januaryStatus.textContent = await action(); }
      catch (error) { januaryStatus.textContent = error.message; }
      finally { button.disabled = false; }
    }

    januaryRecipient.onchange = () => {
      if (januaryRecipient.value && picked.size < 5) picked.add(januaryRecipient.value);
      paintJanuarySelection();
    };
    januaryModels.onclick = () => void januaryAction(januaryModels, async () => {
      const {imagem_pendente} = await januaryApi("janeiro_modelos");
      return imagem_pendente ? "Modelos aprovados. Falta configurar a imagem da oferta." : "Modelos de janeiro disponíveis para o 91.";
    });
    januaryRefresh.onclick = () => void januaryAction(januaryRefresh, async () => {
      const total = await refreshJanuaryFlow();
      return total ? total + " oferta(s) no acompanhamento." : "Nenhuma oferta de janeiro registrada.";
    });
    januarySend.onclick = async () => {
      if (sendingBatch || !picked.size || picked.size > 5) return;
      const batch = campaignRecipients().filter(client => picked.has(client.telefone));
      if (batch.length !== picked.size) {
        updateJanuaryRecipients(campaignRecipients());
        januaryStatus.textContent = "A seleção mudou. Confira os contratos antes de enviar.";
        return;
      }
      sendingBatch = true;
      paintJanuarySelection();
      const results = [];
      try {
        for (const client of batch) {
          januaryStatus.textContent = "Processando "+(results.length+1)+" de "+batch.length+"…";
          try {
            const {status} = await januaryApi("janeiro_enviar", {...client, consentimento:true});
            results.push(client.contrato+": "+(status === "ja_registrado" ? "Oferta já registrada" : statusLabels[status] || "Confira o acompanhamento"));
            if (["aceito","ja_registrado","incerto","recusado"].includes(status)) picked.delete(client.telefone);
          } catch (error) { results.push(client.contrato+": "+error.message); }
        }
        try { await refreshJanuaryFlow(); }
        catch { results.push("Acompanhamento indisponível. Consulte Atualizar acompanhamento."); }
      } finally {
        sendingBatch = false;
        paintJanuarySelection();
        januaryStatus.textContent = results.join(" · ");
      }
    };
    const januaryPanel = $("bussiDeskJanuary");
    const januaryToggle = $("showJanuaryDesk");
    if (januaryPanel && januaryToggle) januaryToggle.onclick = () => {
      januaryPanel.hidden = !januaryPanel.hidden;
      januaryToggle.setAttribute("aria-expanded",String(!januaryPanel.hidden));
      if (!januaryPanel.hidden) januaryRecipient.focus();
    };
    $("openJanuaryDesk").onclick = () => {
      if (januaryPanel && januaryToggle) {
        januaryPanel.hidden = true;
        januaryToggle.setAttribute("aria-expanded","false");
      }
      deskProvider.value = "meta91";
      deskProvider.dispatchEvent(new Event("change"));
      document.querySelector('[data-view="inbox"]')?.click();
    };
  }

  window.addEventListener("bussi:client-saved",() => fillCampaignRecipients());

  function fillCampaignRecipients() {
    const selected = recipientSelect.value;
    recipientSelect.replaceChildren(new Option("Selecione um cliente", ""));
    const recipients = campaignRecipients().sort((left, right) => left.nome.localeCompare(right.nome, "pt-BR"));
    for (const {nome, telefone} of recipients) recipientSelect.add(new Option(nome + " — " + telefone, telefone));
    if (recipients.some(({telefone}) => telefone === selected)) recipientSelect.value = selected;
    const eligible = new Map(recipients.map(row => [row.telefone,row]));
    const directory = new Map();
    for (const client of clients) {
      if (window.BussiClientStages?.isTestRecord(client)) continue;
      const raw = digits(client.phone);
      const telefone = /^\d{10,11}$/.test(raw) ? "55"+raw : raw;
      if (!/^55\d{10,11}$/.test(telefone)) continue;
      const current = directory.get(telefone);
      directory.set(telefone,{telefone,nome:current?.nome || String(client.name || telefone),
        oferta:eligible.get(telefone) || null,contrato:current?.contrato || String(client.contract || ""),
        email:current?.email || String(client.email || "")});
    }
    window.BussiDesk?.setDirectory([...directory.values()]);
    updateJanuaryRecipients(recipients);
    announceCampaignRecipient();
    document.dispatchEvent(new CustomEvent("bussi:campaign-examples", {detail:window.BussiClientStages?.getTests() || []}));
  }

  function announceCampaignRecipient() {
    const selected = campaignRecipients().find(({telefone}) => telefone === recipientSelect.value);
    const detail = selected ? {nome:selected.nome,telefone:selected.telefone,original:selected.original,desconto:selected.desconto} : null;
    document.dispatchEvent(new CustomEvent("bussi:campaign-recipient", {detail}));
  }
  recipientSelect.onchange = () => {
    announceCampaignRecipient();
  };

  const deliveryLabels = {
    reservado: "Reservado", aceito: "Aceito pela Meta", sent: "Enviado", delivered: "Entregue",
    read: "Lido", failed: "Falhou na entrega", recusado: "Recusado", incerto: "Retorno indeterminado",
    ja_registrado: "Já registrado",
  };
  const flowDate = new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo",
  });

  async function loadWhatsAppFlow(offset = 0) {
    if (flowBusy) return;
    flowBusy = true;
    flowRefresh.disabled = true;
    flowStatus.textContent = "Carregando acompanhamento…";
    try {
      const {entregas} = await api("/functions/v1/bussi-whatsapp", {action: "fluxo", offset});
      document.dispatchEvent(new CustomEvent("bussi:campaign-flow", {detail: entregas}));
      void window.BussiClientStages?.refreshStages();
      flowRows.replaceChildren();
      for (const delivery of entregas) {
        const row = flowRows.insertRow();
        const event = (label, when) => when ? label + " · " + flowDate.format(new Date(when)) : label;
        const cells = [
          delivery.nome + " — " + delivery.telefone,
          event(deliveryLabels[delivery.oferta_status] || "Aguardando", delivery.oferta_em),
          event(delivery.resposta_em ? "Confirmado" : "Aguardando resposta", delivery.resposta_em),
          event(deliveryLabels[delivery.fatura_status] || "Aguardando", delivery.fatura_em),
          event(delivery.abertura_em ? "Aberta no navegador" : "Aguardando clique", delivery.abertura_em),
          event(({aberta:"Aguardando pagamento", processando:"Processando", pendente:"Pix pendente",
            pago:"Pago", reembolsado:"Reembolsado", cancelado:"Cancelado"})[delivery.pagamento] || "Aguardando fatura", delivery.pago_em),
        ];
        for (const value of cells) row.insertCell().textContent = value;
        const closing = row.insertCell();
        closing.textContent = delivery.encerramento_em ? event(deliveryLabels[delivery.encerramento_status] || "Aguardando", delivery.encerramento_em) : "Aguardando confirmação do pagamento";
        const handoff = row.insertCell();
        handoff.textContent = delivery.atendente_em
          ? event("Atendimento solicitado", delivery.atendente_em) : "Sem solicitação";
        if (delivery.atendente_em) {
          const conversation = document.createElement("a");
          conversation.href = "https://wa.me/" + encodeURIComponent(delivery.telefone);
          conversation.target = "_blank";
          conversation.rel = "noopener noreferrer";
          conversation.textContent = "Abrir conversa manual";
          const notice = deliveryLabels[delivery.atendente_aviso_status];
          if (notice) handoff.append(document.createElement("br"), "Aviso: " + notice);
          handoff.append(document.createElement("br"), conversation);
        }
      }
      flowOffset = offset;
      flowPrevious.disabled = offset === 0;
      flowNext.disabled = entregas.length < 50;
      flowStatus.textContent = entregas.length ? "Envios " + (offset + 1) + " a " + (offset + entregas.length) + "." : "Nenhum envio nesta página.";
    } catch (error) {
      flowStatus.textContent = error.message;
    } finally {
      flowRefresh.disabled = false;
      flowBusy = false;
    }
  }

  flowRefresh.onclick = () => void loadWhatsAppFlow(flowOffset);
  flowPrevious.onclick = () => void loadWhatsAppFlow(Math.max(0, flowOffset - 50));
  flowNext.onclick = () => void loadWhatsAppFlow(flowOffset + 50);
  document.querySelector('button[data-view="campaigns"]').addEventListener("click", () => {
    fillCampaignRecipients();
    void loadWhatsAppFlow();
  });
  function showLogin(){const mobile=$("bussiMobileOriginal"); if(mobile?.hasAttribute("src"))mobile.removeAttribute("src"); document.documentElement.classList.remove("v11-importing");document.documentElement.classList.remove("bussi-v11");$("bussiV11Nav").hidden=true;jwt=null;factor=null;$("nitroLoginForm").hidden=false;$("nitroVerifyForm").hidden=true;$("nitroWorkspace").hidden=true;$("nitroLogout").hidden=true;$("generateCharge").disabled=true;$("printInvoice").disabled=true;resetRequest();if(typeof showAuth==="function")showAuth();}
  async function handle(action){
    if(busy)return;
    busy=true;
    try{await action();}catch(err){status(err?.message||"Não foi possível concluir.");}
    finally{busy=false;}
  }
  async function openVerifiedWorkspace(remembered=false){
    const {data:{user},error:userError}=await auth.auth.getUser();
    if(userError)throw userError;
    if(!user)throw Object.assign(Error("Sessão inválida. Entre novamente."), {status:401});
    const {data:assurance,error:assuranceError}=await auth.auth.mfa.getAuthenticatorAssuranceLevel();
    if(assuranceError)throw assuranceError;
    if(assurance?.currentLevel!=="aal2")throw Object.assign(Error("É necessária uma verificação do autenticador para esta sessão."), {status:401});
    // A validação da função SQL confirma também a condição de administrador.
    await api("/rest/v1/rpc/bussi_dashboard_faturas",{});
    if (!app11) await window.BussiClientStages?.refreshFixtures();
    if (app11 && deskProvider) {
      document.documentElement.classList.add("bussi-v11");
      const mobile = $("bussiMobileOriginal");
      if (!mobile.hasAttribute("src")) mobile.src = mobile.dataset.src;
      $("bussiMobileReturn").onclick = () => document.documentElement.classList.remove("v11-importing");
      $("bussiV11Nav").hidden = false;
      deskProvider.value = "meta11";
      deskProvider.dispatchEvent(new Event("change"));
      document.querySelector('button[data-view="inbox"]')?.click();
    }
    if(typeof enterApp==="function")enterApp();

    $("nitroLoginForm").hidden=true;$("nitroVerifyForm").hidden=true;
    $("nitroWorkspace").hidden=false;$("nitroLogout").hidden=false;
    $("generateCharge").disabled=false;
    status(remembered?"Sessão reconhecida neste navegador. Autenticador não solicitado novamente.":"Acesso BUSSI confirmado. Sessão lembrada neste navegador.");
    try{await startCloudSync();}catch(err){syncStatus("Nuvem indisponível: alterações continuam salvas neste navegador.",true);}
    if (document.documentElement.classList.contains("bussi-v11")) {
      void handle(async () => { fillCampaignRecipients(); await history(); await summary(); });
      return;
    }
    fillCampaignRecipients();
    await history();await summary();
  }
  $("nitroLoginForm").addEventListener("submit",event=>{
    event.preventDefault();void handle(async()=>{
      if(!window.isSecureContext)throw Error("Acesse o BUSSI usando HTTPS.");
      try{
        const {data,error}=await auth.auth.signInWithPassword({email:$("nitroEmail").value.trim(),password:$("nitroPassword").value});
        if(error)throw error;
        const {data:userData,error:userError}=await auth.auth.getUser();
        if(userError)throw userError;
        factor=(userData.user?.factors||data.user?.factors||[]).find(f=>f.factor_type==="totp"&&f.status==="verified")?.id;
        if(!factor)throw Error("Esta conta precisa ter o autenticador TOTP configurado.");
        $("nitroLoginForm").hidden=true;$("nitroVerifyForm").hidden=false;$("nitroLogout").hidden=false;
        status("Informe o código de seis dígitos do autenticador somente para autorizar a sessão.");
        $("nitroCode").focus();
      }finally{$("nitroPassword").value="";}
    });
  });
  $("nitroVerifyForm").addEventListener("submit",event=>{
    event.preventDefault();void handle(async()=>{
      if(!factor)throw Error("Entre com seu e-mail novamente.");
      try{
        const {error}=await auth.auth.mfa.challengeAndVerify({factorId:factor,code:$("nitroCode").value.trim()});
        if(error)throw error;
        await openVerifiedWorkspace(false);
      }finally{$("nitroCode").value="";}
    });
  });
  $("nitroLogout").addEventListener("click",()=>void handle(async()=>{
    await auth.auth.signOut({scope:"local"});
    stopCloudSync();showLogin();status("Sessão encerrada. Os registros permanecem preservados na nuvem.");
  }));
  window.addEventListener("bussi:logout",()=>void auth.auth.signOut({scope:"local"}).finally(()=>{stopCloudSync();showLogin();}));
  // Uma nova visita recupera a sessão AAL2 existente; não substitui MFA por uma flag local.
  const retrySession = $("bussiV11RetrySession");
  let restoringSession = false;
  async function restoreVerifiedSession(){
    if (restoringSession) return;
    restoringSession = true;
    if (app11) {
      $("nitroLoginForm").hidden = true;
      retrySession.hidden = true;
      status("Recuperando sua sessão…");
    }
    try{
      const {data:{session},error}=await auth.auth.getSession();
      if(error)throw error;
      if(!session){showLogin();if(app11)status("");return;}
      await openVerifiedWorkspace(true);
    }catch(error){
      if (app11 && ![401,403].includes(error?.status) &&
          !["session_not_found","refresh_token_not_found","refresh_token_already_used"].includes(error?.code)) {
        retrySession.hidden = false;
        status("Sua sessão ainda está salva. Tente reconectar.");
        return;
      }
      showLogin();
      status("Entre novamente e confirme o autenticador para reativar a sessão.");
    }finally{
      restoringSession = false;
    }
  }
  if (app11) {
    retrySession.onclick = () => void restoreVerifiedSession();
    window.addEventListener("online", () => { if (!retrySession.hidden) void restoreVerifiedSession(); });
  }

  // Sincronização do CRM: snapshots versionados protegidos por RLS e AAL2.
  const BACKUP_TABLE="/rest/v1/bussi_portal_arquivos";
  const MARKER_KEY="bussi.cloud.last_signature.v1";
  const DIRTY_KEY="bussi.cloud.unsynced.v1";
  const RESET_ID="bussi_20261121_payment_0013", CUTOVER_KEY="bussi.resetId.v1";
  const cloudKeys={clients:"bussi.clients.v1",campaigns:"bussi.campaigns.v1",charges:"bussi.charges.v1",
    settings:"bussi.settings.v1",events:"bussi.events.v1",daily:"bussi.events.daily.v1",
    activity:"bussi.events.activity.v1",invoiceNext:"bussi.invoice.next.v1",chargeDraft:"bussi.charge.draft.v1"};
  function syncStatus(message,error=false){
    const el=$("bussiCloudSyncStatus");if(el){el.textContent=message;el.style.color=error?"#a43b3b":"#17634d";}
  }
  function readLocal(k,fallback){
    try{const v=localStorage.getItem(k);return v===null?fallback:JSON.parse(v)}catch{return fallback;}
  }
  function captureSnapshot(){
    const result={version:6,resetId:RESET_ID,clients:[],campaigns:[],charges:[],settings:{}};
    for(const [k,key] of Object.entries(cloudKeys)){
      const defaultVal=k==="invoiceNext"?14:k==="chargeDraft"||k==="settings"||k==="daily"||k==="activity"?{}:[];
      result[k]=readLocal(key,defaultVal);
    }
    if(!Array.isArray(result.clients))result.clients=[];
    result.clients=result.clients.filter(c=>!seededFake(c));
    if(!Array.isArray(result.charges))result.charges=[];
    if(!Array.isArray(result.campaigns))result.campaigns=[];
    if(!result.settings||typeof result.settings!=="object"||Array.isArray(result.settings))result.settings={};
    // Nunca persistir material de autenticação ou credenciais no backup.
    for(const key of Object.keys(result.settings)){
      if(/password|secret|token|credential|otp|session/i.test(key))delete result.settings[key];
    }
    return result;
  }
  function parseRemote(data){
    if(!data||typeof data!=="object"||!Array.isArray(data.clients)||!Array.isArray(data.campaigns)||
       !Array.isArray(data.charges)||!data.settings||typeof data.settings!=="object")throw Error("Arquivo remoto BUSSI inválido.");
    return data;
  }
  function rowKey(row,type){
    if(type==="clients")return String(row?.contract||"").toLowerCase().trim()||String(row?.document||"").trim();
    if(type==="charges")return String(row?.invoice||row?.id||"").trim();
    if(type==="campaigns")return String(row?.id||row?.name||"").trim();
    return String(row?.id||row?.at||JSON.stringify(row));
  }
  function mergeRows(remote,local,type){
    const map=new Map();let k=0;
    for(const item of [...remote,...local]){
      if(!item||typeof item!=="object")continue;
      if(type==="clients"&&seededFake(item))continue;
      const key=rowKey(item,type)||"unknown_"+(k++);
      map.set(key,item);
    }
    return [...map.values()];
  }
  function restoreSnapshot(remote,mergeLocal=false){
    const stored=captureSnapshot();
    const data=parseRemote(remote);
    const next={
      ...data,
      clients:mergeLocal?mergeRows(data.clients,stored.clients,"clients"):data.clients.filter(c=>!seededFake(c)),
      campaigns:mergeLocal?mergeRows(data.campaigns,stored.campaigns,"campaigns"):data.campaigns,
      charges:mergeLocal?mergeRows(data.charges,stored.charges,"charges"):data.charges,
      settings:mergeLocal?{...data.settings,...stored.settings}:data.settings
    };
    if(mergeLocal){
      next.events=mergeRows(Array.isArray(data.events)?data.events:[],Array.isArray(stored.events)?stored.events:[],"events");
      next.daily={...(data.daily||{}),...(stored.daily||{})};
      next.activity={...(data.activity||{}),...(stored.activity||{})};
      next.invoiceNext=Math.max(Number(data.invoiceNext)||11,Number(stored.invoiceNext)||11);
    }
    cloudRestore=true;
    try{
      for(const [field,key] of Object.entries(cloudKeys)){
        if(field==="chargeDraft" && mergeLocal && localStorage.getItem(key)!==null)continue; // edição após limpeza
        if(next[field]!==undefined)localStorage.setItem(key,JSON.stringify(next[field]));
      }
      clients=next.clients;campaigns=next.campaigns;charges=next.charges;settings=next.settings;
      if(typeof persistAll==="function")persistAll();
      if(typeof renderAll==="function")renderAll();
      if(typeof restoreChargeDraft==="function")restoreChargeDraft();
    }finally{cloudRestore=false;}
  }
  async function snapshotSignature(data){
    const raw=new TextEncoder().encode(JSON.stringify(data));
    const bytes=await crypto.subtle.digest("SHA-256",raw);
    return [...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,"0")).join("");
  }
  async function uploadSnapshot(force=false){
    if(!cloudReady||cloudBusy||cloudRestore)return;
    cloudBusy=true;
    try{
      let snapshot=captureSnapshot(),sig=await snapshotSignature(snapshot);
      if(!force&&sig===cloudSignature){
        const heads=await api(BACKUP_TABLE+"?select=id&order=criado_em.desc,id.desc&limit=1",undefined,"GET");
        if(heads?.[0]?.id===cloudLastId)return;
      }
      // Antes de gravar, verificar se outro navegador salvou uma versão mais recente.
      const copies=await api(BACKUP_TABLE+"?select=id,conteudo&order=criado_em.desc,id.desc&limit=1",undefined,"GET");
      const latest=Array.isArray(copies)?copies[0]:null;
      if(!latest?.id||!latest?.conteudo)throw Error("Backup remoto indisponível.");
      const remote=parseRemote(latest.conteudo);
      if(remote.resetId!==RESET_ID)throw Error("Versão remota incompatível com a base limpa.");
      if(cloudLastId && latest.id!==cloudLastId){
        const pending=sig!==cloudSignature&&localStorage.getItem(DIRTY_KEY)==="1";
        // Dados de outro dispositivo nunca são substituídos por uma cópia antiga.
        restoreSnapshot(remote,pending);
        cloudLastId=latest.id;
        snapshot=captureSnapshot();
        sig=await snapshotSignature(snapshot);
        if(!pending){
          cloudSignature=sig;
          localStorage.setItem(MARKER_KEY,sig);
          syncStatus("Atualizado com os registros mais recentes da nuvem.");
          return;
        }
      }else if(!cloudLastId)cloudLastId=latest.id;
      // Receber o id do novo snapshot confirma que a gravação realmente ocorreu.
      const result=await api(BACKUP_TABLE+"?select=id",{conteudo:snapshot});
      if(!Array.isArray(result)||typeof result[0]?.id!=="string")
        throw Error("O servidor não confirmou o salvamento.");
      cloudLastId=result[0].id;
      cloudSignature=sig;
      localStorage.setItem(MARKER_KEY,sig);
      localStorage.removeItem(DIRTY_KEY);
      syncStatus("Nuvem sincronizada · "+new Date().toLocaleString("pt-BR"));
    }catch(error){
      localStorage.setItem(DIRTY_KEY,"1");
      syncStatus("Nuvem pendente: "+String(error.message||"falha de rede")+". Dados locais preservados.",true);
    }finally{cloudBusy=false;}
  }
  function scheduleCloudSync(){
    if(cloudRestore)return;
    localStorage.setItem(DIRTY_KEY,"1");
    if(!cloudReady)return;
    clearTimeout(cloudTimer);
    cloudTimer=setTimeout(()=>void uploadSnapshot(),1800);
  }
  function stopCloudSync(){
    cloudReady=false;cloudSignature="";cloudLastId=null;clearTimeout(cloudTimer);
  }
  async function startCloudSync(){
    const copies=await api(BACKUP_TABLE+"?select=id,conteudo,assinatura,criado_em&order=criado_em.desc,id.desc&limit=1",undefined,"GET");
    const latest=Array.isArray(copies)?copies[0]:null;
    const local=captureSnapshot();
    const lastDeviceSignature=localStorage.getItem(MARKER_KEY);
    const hasUnsynced=localStorage.getItem(DIRTY_KEY)==="1"||
      (!lastDeviceSignature&&(local.clients.length||local.campaigns.length||local.charges.length));
    if(latest?.conteudo){
      const remote=parseRemote(latest.conteudo);
      if(remote.resetId!==RESET_ID)throw Error("A limpeza financeira não consta no backup. Sincronização bloqueada.");
      const firstLoad=localStorage.getItem(CUTOVER_KEY)!==RESET_ID;
      const merge=!firstLoad && Boolean(hasUnsynced);
      const remoteSig=await snapshotSignature(remote);
      restoreSnapshot(remote,merge);
      cloudLastId=latest.id;
      cloudSignature=merge?remoteSig:await snapshotSignature(captureSnapshot());
      if(!merge)localStorage.removeItem(DIRTY_KEY);
      localStorage.setItem(CUTOVER_KEY,RESET_ID);
      syncStatus(merge?"Dados novos locais reunidos com o backup.":"Base limpa recuperada da nuvem.");
    }else{
      throw Error("O backup inicial do BUSSI não foi encontrado.");
    }
    cloudReady=true;
    await uploadSnapshot();
  }
  window.addEventListener("bussi:datachange",scheduleCloudSync);
  window.addEventListener("online",()=>void uploadSnapshot());
  document.addEventListener("visibilitychange",()=>{
    if(document.visibilityState==="visible"&&cloudReady)void uploadSnapshot();
  });
  // Abrir e manter dados em sincronia sem criar cópias iguais.
  setInterval(()=>{if(cloudReady)void uploadSnapshot();},15000);
  window.BussiCloudSync={sync:()=>uploadSnapshot(true),get active(){return cloudReady;}};
  function linkFor(row){
    const n=Number(row.numero);
    if(!Number.isSafeInteger(n)||n<1||!/^[a-f0-9]{64}$/.test(String(row.token||"")))throw Error("Link retornado incompleto.");
    return "https://pay.consigbeneficio.com.br/fatura"+String(n).padStart(4,"0")+"#"+row.token;
  }
  function makeLink(row, label){
    const a=document.createElement("a");a.href=linkFor(row);a.textContent=label;a.rel="noopener noreferrer";a.target="_blank";return a;
  }
  function paidDocumentLink(row,page,label){
    if(!["fatura.html","comprovante-liquidacao.html"].includes(page))throw Error("Página de fatura inválida.");
    const base=page==="comprovante-liquidacao.html" ? "https://pay.consigbeneficio.com.br/" : "https://consigbeneficios.github.io/bussi/";
    const url=new URL(page,base);
    url.hash="numero="+encodeURIComponent(row.numero)+"&token="+encodeURIComponent(row.token);
    const a=document.createElement("a");a.href=url.href;a.textContent=label;a.target="_blank";a.rel="noopener noreferrer";return a;
  }
  function receiptLink(row){
    return paidDocumentLink(row,"comprovante-liquidacao.html","Comprovante");
  }
  function clientInfo(){
    const c=typeof selectedChargeClient==="function"?selectedChargeClient():null;
    if(!c)throw Error("Selecione um cliente real no CRM.");
    const name=String(c.name??"").trim(),contract=String(c.contract??"").trim();
    const phone=digits(c.phone),document=digits(c.document),email=String(c.email??"").trim().toLowerCase();
    if(name.length<5||!name.includes(" ")||contract.length<3||!/^\d{10,11}$/.test(phone)||phone.startsWith("00")||![11,14].includes(document.length)||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){
      throw Error("Cadastro incompleto: abra CRM / Clientes e confira nome, contrato, CPF/CNPJ, telefone e e-mail.");
    }
    if((document.length===11&&!cpfOk(document))||(document.length===14&&!cnpjOk(document)))throw Error("Confira o CPF/CNPJ cadastrado no CRM.");
    return {name,contract,phone,document,email};
  }
  $("generateCharge").addEventListener("click",event=>{
    event.preventDefault();
    void handle(async()=>{
      if(!jwt||$("nitroWorkspace").hidden)throw Error("Confirme seu acesso administrativo ao BUSSI primeiro.");
      const payer=clientInfo();
      const amount=cents($("chargeOriginal").value);
      const desc=$("chargeDesc").value.trim();
      if(!amount||amount<200||desc.length<8||desc.length>180)throw Error("Informe a descrição contratual e o valor original válido.");
      if(Number($("chargeDiscount").value)!==50)throw Error("Esta emissão usa desconto fixo de 50%.");
      const expected=Math.ceil(amount/2),given=cents($("chargeFinal").value);
      if(given!==expected)throw Error("Valor de desconto inconsistente; confira o valor original.");
      // Abra a aba no clique para preservar a permissão do navegador durante a emissão.
      const invoiceTab=window.open("about:blank","_blank");
      if(invoiceTab)invoiceTab.opener=null;
      const oldDisabled=$("generateCharge").disabled;
      $("generateCharge").disabled=true;
      let opened=false;
      try{
        const emissionId=requestId??=crypto.randomUUID();
        const row=await api("/rest/v1/rpc/bussi_emitir_link_cliente",{p_descricao:desc,p_original:amount,p_pedido:emissionId,p_pagador:payer,p_contrato:payer.contract});
        lastLink=linkFor(row);
        $("nitroGenerated").hidden=false;$("nitroGeneratedLink").value=lastLink;
        $("nitroGeneratedNumber").textContent="fatura"+String(row.numero).padStart(4,"0");
        $("printInvoice").disabled=false;
        if(requestId===emissionId)requestId=null;
        if(invoiceTab&&!invoiceTab.closed){
          try{
            invoiceTab.location.replace(lastLink);
            opened=true;
          }catch{/* O link continua disponível no painel. */}
        }
        status(opened
          ?"Fatura emitida e aberta em outra aba. Continue a finalização na página da fatura."
          :"Fatura emitida. Clique em Abrir para continuar a finalização.");
        await history();await summary();
      }finally{
        if(invoiceTab&&!invoiceTab.closed&&!opened)invoiceTab.close();
        $("generateCharge").disabled=oldDisabled;
      }
    });
  });
  for(const id of ["chargeClient","chargeOriginal","chargeDiscount","chargeDesc"]){
    $(id)?.addEventListener("input",resetRequest);$(id)?.addEventListener("change",resetRequest);
  }
  $("printInvoice").addEventListener("click",()=>{if(lastLink)window.open(lastLink,"_blank","noopener,noreferrer");});
  $("nitroOpenGenerated").addEventListener("click",()=>{if(lastLink)window.open(lastLink,"_blank","noopener,noreferrer");});
  $("nitroCopyGenerated").addEventListener("click",async()=>{if(!lastLink)return;try{await navigator.clipboard.writeText(lastLink);status("Link seguro da fatura copiado.");}catch{prompt("Copie o link:",lastLink);}});
  async function history(older=false){
    if(!jwt)return;
    const rows=await api("/rest/v1/rpc/bussi_historico_faturas",{p_antes:older?before:null});
    if(!Array.isArray(rows))throw Error("Histórico de faturas indisponível.");
    if(!older)$("nitroHistory").replaceChildren();
    for(const r of rows){
      const row=document.createElement("tr");
      const number=document.createElement("td"),customer=document.createElement("td"),description=document.createElement("td"),
        original=document.createElement("td"),value=document.createElement("td"),situation=document.createElement("td"),link=document.createElement("td");
      number.textContent="fatura"+String(r.numero).padStart(4,"0");
      customer.textContent=[r.cliente||"Sem identificação",r.contrato||""].filter(Boolean).join(" · ");
      description.textContent=r.descricao;
      original.textContent=brl(Number(r.original_centavos||0)/100);
      value.textContent=brl(Number(r.valor_centavos||0)/100);
      situation.textContent=r.situacao;
      try{
        link.append(makeLink(r,"Abrir fatura"));
        if(r.situacao==="pago"){
          link.append(document.createTextNode(" · "),receiptLink(r));
        }
      }catch{link.textContent="Indisponível";}
      row.append(number,customer,description,original,value,situation,link);$("nitroHistory").append(row);
    }
    if(!older&&!rows.length){const tr=document.createElement("tr"),td=document.createElement("td");td.colSpan=7;td.textContent="Nenhuma fatura emitida.";tr.append(td);$("nitroHistory").append(tr);}
    before=rows.at(-1)?.numero??null;$("nitroMore").hidden=rows.length<50;
  }
  // Indicadores financeiros consolidados no próprio banco do BUSSI.
  // O gateway de pagamento não emite faturas nem determina valores.
  window.BussiServerKpis={
    data:null,
    apply(){
      const d=this.data;if(!d)return;
      const nodes={
        mCharges:String(d.faturas),
        mConfirmed:String(d.pagas),
        mPaidValue:brl(Number(d.recebido_centavos||0)/100),
        mPaidCount:d.pagas+" recebimento(s) confirmado(s)",
        mPendingValue:brl(Number(d.aguardando_centavos||0)/100),
        mPendingCount:d.aguardando+" fatura(s) aguardando pagamento"
      };
      for(const [id,value] of Object.entries(nodes)){const node=$(id);if(node)node.textContent=value;}
    }
  };
  async function summary(){
    if(!jwt)return;
    const [data,metrics]=await Promise.all([
      api("/rest/v1/rpc/bussi_resumo_recebimentos",{}),
      api("/rest/v1/rpc/bussi_dashboard_faturas",{})
    ]);
    $("nitroSummary").textContent=Number(data.quantidade||0)+" recebimento(s) confirmado(s) pela Nitro · "+brl(Number(data.total_centavos||0)/100);
    if(!metrics||!Number.isSafeInteger(Number(metrics.faturas)))throw Error("Indicadores BUSSI indisponíveis.");
    window.BussiServerKpis.data=metrics;
    window.BussiServerKpis.apply();
  }
  $("nitroRefresh").addEventListener("click",()=>void handle(async()=>{await history();await summary();status("Situação consultada no servidor.");}));
  $("nitroMore").addEventListener("click",()=>void handle(()=>history(true)));
  showLogin();
  void restoreVerifiedSession();
})();
