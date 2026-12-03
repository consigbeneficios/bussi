"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const pane = $("inbox");
  const menuCloseTimers91 = new WeakMap();

  // O menu fecha três segundos após a saída do mouse.
  function trackMenuPointer91(event) {
    if (event.pointerType !== "mouse" || !(event.target instanceof Element)) return;
    const menu = event.target.closest("details[open]");
    if (!menu || menu.contains(event.relatedTarget)) return;
    clearTimeout(menuCloseTimers91.get(menu));
    if (event.type === "pointerout") {
      menuCloseTimers91.set(menu,setTimeout(() => {
        if (!menu.matches(":hover")) menu.open = false;
      },3000));
    }
  }

  pane.addEventListener("pointerout",trackMenuPointer91);
  pane.addEventListener("pointerover",trackMenuPointer91);

  if (!pane) return;
  const nav = document.querySelector('button[data-view="inbox"]');
  const desk = pane.querySelector(".bussi-desk");
  const threadBox = $("bussiDeskThreads");
  const messages = $("bussiDeskMessages");
  const history = pane.querySelector(".bussi-desk-history");
  const input = $("bussiDeskText");
  const send = $("bussiDeskSend");
  const search = $("bussiDeskSearch");
  const older = $("bussiDeskOlder");
  const note = $("bussiDeskStatus");
  const timestamp = new Intl.DateTimeFormat("pt-BR",{dateStyle:"short",timeStyle:"short",timeZone:"America/Sao_Paulo"});
  const shortTime = new Intl.DateTimeFormat("pt-BR",{hour:"2-digit",minute:"2-digit",timeZone:"America/Sao_Paulo"});
  const states = {reservado:"Processando",aceito:"Aceito pela Meta",sent:"Enviado",delivered:"Entregue",read:"Lido",
    failed:"Falha na entrega",recusado:"Recusado",incerto:"Indeterminado"};
  let api, selected, canReply = false, sending = false, listSeq = 0, historySeq = 0, debounce;
  let contacts = [], chat = [], offset = 0;
  let hasMoreContacts = false, loadedContactQuery = "", loadingContactQuery = null;
  const drafts = new Map();
  const provider = $("bussiDeskProvider");
  const channelButtons91 = [...pane.querySelectorAll("[data-desk-channel]")];
  const paintChannels91 = () => channelButtons91.forEach(button =>
    button.setAttribute("aria-pressed",String(button.dataset.deskChannel === provider.value)));
  for (const button of channelButtons91) button.onclick = () => {
    button.closest("details").open = false;
    if (provider.value !== button.dataset.deskChannel) {
      provider.value = button.dataset.deskChannel;
      provider.dispatchEvent(new Event("change"));
    }
    button.closest("details").querySelector("summary").focus();
  };
  provider.addEventListener("change",paintChannels91);
  paintChannels91();

  const isNovus = () => provider.value === "novus";
  const contactKey = contact => isNovus() ? contact?.id : contact?.telefone;
  const draftKey = id => provider.value + ":" + id;
  const route = (direct, novus) => isNovus() ? novus : direct;
  const address = id => isNovus() ? {id} : {telefone:id};

  const tools91 = $("bussiDeskTools91");
  const file91 = $("bussiDeskFile91"), record91 = $("bussiDeskRecord91");
  const sendFile91 = $("bussiDeskSendFile91"), loadModels91 = $("bussiDeskLoadModels91");
  const models91 = $("bussiDeskModels91"), modelButtons91 = $("deskModelButtons91");
  const sendModel91 = $("bussiDeskSendModel91"), toolsStatus91 = $("bussiDeskToolsStatus91");
  const modelsByKey91 = new Map();
  const modelFields91 = $("deskModelFields91");
  const modelPreview91 = $("deskModelPreview91");
  const modelOffer91 = $("deskModelOffer91");
  let attachment91, recorder91, toolsContact91;
  const maxMedia91 = 4 * 1024 * 1024;
  const recordingType91 = ["audio/mp4","audio/ogg;codecs=opus"]
    .find(type => window.MediaRecorder?.isTypeSupported(type));
  const active91 = () => provider.value === "meta91" && !!selected;
  const contact91 = () => active91() ? contactKey(selected) : null;

  function syncTools91() {
    if (!tools91) return;
    const phone = contact91();
    if (phone !== toolsContact91) {
      toolsContact91 = phone;
      showDeskAction91(null);
      if (models91.value) {models91.value = ""; models91.onchange?.();}
      if (recorder91?.state === "recording") recorder91.stop();
      file91.value = "";
      attachment91 = null;
      toolsStatus91.textContent = "";
    }
    tools91.hidden = !phone;
    file91.disabled = !phone || !canReply || sending;
    record91.disabled = !phone || !canReply || sending || !recordingType91;
    record91.title = recordingType91 ? "" : "Use um arquivo de áudio neste navegador.";
    sendFile91.disabled = file91.disabled || !attachment91 || recorder91?.state === "recording";
    loadModels91.disabled = !phone || sending;
    sendModel91.disabled = loadModels91.disabled || !modelsByKey91.get(models91.value)?.manual ||
      (modelsByKey91.get(models91.value)?.name === "blackconfirmapag" && !labels91.get(phone)?.pago) ||
      [...modelFields91.querySelectorAll("input")].some(field => !field.value.trim());
  }

  function mediaBase64(file) {
    return new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(Error("Não foi possível ler o arquivo."));
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.readAsDataURL(file);
    });
  }

  async function sendTool91(action, fields) {
    const phone = contact91();
    if (!phone || sending || !api) return;
    sending = true;
    setComposer();
    toolsStatus91.textContent = "Enviando…";
    try {
      const values = await fields();
      if (contact91() !== phone) return;
      const {status} = await api({action,telefone:phone,pedido:crypto.randomUUID(),...values});
      if (contact91() !== phone) return;
      toolsStatus91.textContent = states[status] || (status === "ja_registrado" ? "Envio já registrado." : "Confira o histórico.");
      if (action === "atendimento_midia" && status !== "recusado") {
        attachment91 = null;
        file91.value = "";
      }
      void loadContacts();
      await loadHistory();
    } catch (error) {
      if (contact91() === phone) toolsStatus91.textContent = error.message;
    } finally {
      sending = false;
      setComposer();
    }
  }

  const actionButtons91 = [...(tools91?.querySelectorAll("button[aria-controls]") ?? [])];
  function showDeskAction91(id) {
    for (const button of actionButtons91) {
      const panel = $(button.getAttribute("aria-controls"));
      panel.hidden = panel.id !== id;
      button.setAttribute("aria-expanded",String(!panel.hidden));
    }
  }

  if (tools91) {
    for (const button of actionButtons91) {
      button.onclick = () => {
        const id = button.getAttribute("aria-controls");
        showDeskAction91($(id).hidden ? id : null);
      };
    }
    tools91.querySelectorAll("[data-desk-emoji]").forEach(button => {
      button.disabled = false;
      button.onclick = () => {
        if (input.disabled) return;
        input.setRangeText(button.dataset.deskEmoji,input.selectionStart,input.selectionEnd,"end");
        input.dispatchEvent(new Event("input"));
        input.focus();
      };
    });
    modelOffer91.onclick = () => {
      const toggle = $("showJanuaryDesk");
      if (toggle.getAttribute("aria-expanded") === "false") toggle.click();
      const recipient = $("januaryRecipient");
      if ([...recipient.options].some(option => option.value === contact91())) {
        recipient.value = contact91();
        recipient.dispatchEvent(new Event("change"));
      }
    };
    for (const button of tools91.querySelectorAll("[data-quick-model91]")) {
      button.onclick = async () => {
        const phone = contact91();
        if (!phone) return;
        const name = button.dataset.quickModel91;
        if (name === "blackconfirmapag" && !labels91.get(phone)?.pago) {
          toolsStatus91.textContent = "A confirmação fica disponível após a conciliação do pagamento.";
          return;
        }
        showDeskAction91("deskModelsPanel91");
        if (![...modelsByKey91.values()].some(model => model.name === name)) await loadModels91.onclick();
        if (contact91() !== phone) return;
        const model = [...modelsByKey91.values()].find(item => item.name === name && item.language === "pt_BR");
        if (!model) {toolsStatus91.textContent = "Modelo indisponível na Meta."; return;}
        models91.value = model.key;
        models91.dispatchEvent(new Event("change"));
      };
    }
    file91.onchange = () => {
      attachment91 = file91.files[0];
      if (attachment91?.size > maxMedia91) {
        file91.value = "";
        attachment91 = null;
        toolsStatus91.textContent = "O anexo pode ter até 4 MB.";
      } else toolsStatus91.textContent = attachment91 ? "Anexo selecionado. Confira antes de enviar." : "";
      syncTools91();
    };
    sendFile91.onclick = () => {
      const file = attachment91;
      if (!file || sendFile91.disabled) return;
      void sendTool91("atendimento_midia",async () => ({
        arquivo:await mediaBase64(file),mime:file.type.split(";")[0],nome_arquivo:file.name,
      }));
    };
    record91.onclick = async () => {
      if (recorder91?.state === "recording") {recorder91.stop(); return;}
      const phone = contact91();
      record91.disabled = true;
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({audio:true});
        if (contact91() !== phone || !canReply) {stream.getTracks().forEach(track => track.stop()); return;}
        const chunks = [];
        const recording = new MediaRecorder(stream,{mimeType:recordingType91});
        recorder91 = recording;
        const limit = setTimeout(() => {if (recording.state === "recording") recording.stop();},120000);
        recording.ondataavailable = event => {if (event.data.size) chunks.push(event.data);};
        recording.onstop = () => {
          clearTimeout(limit);
          stream.getTracks().forEach(track => track.stop());
          record91.textContent = "Gravar áudio";
          if (contact91() === phone) {
            const mime = recording.mimeType.split(";")[0];
            const file = new File(chunks,"audio."+(mime === "audio/mp4" ? "m4a" : "ogg"),{type:mime});
            attachment91 = file.size && file.size <= maxMedia91 ? file : null;
            file91.value = "";
            if (attachment91) showDeskAction91("deskMediaPanel91");
            toolsStatus91.textContent = attachment91 ? "Áudio pronto. Clique em Enviar anexo para enviar." : "Áudio inválido ou acima de 4 MB.";
          }
          syncTools91();
        };
        recording.start();
        record91.textContent = "Parar gravação";
        toolsStatus91.textContent = "Gravando áudio…";
      } catch {
        stream?.getTracks().forEach(track => track.stop());
        toolsStatus91.textContent = "Não foi possível abrir o microfone.";
      } finally {syncTools91();}
    };
    loadModels91.onclick = async () => {
      const phone = contact91();
      loadModels91.disabled = true;
      try {
        const {modelos} = await api({action:"atendimento_modelos"});
        if (contact91() !== phone) return;
        models91.replaceChildren(new Option("Selecionar modelo",""));
        modelsByKey91.clear();
        modelButtons91.replaceChildren();
        const allowed = new Set(["blackatendente","blackconsig_janeiro","blackconsigconfe_janeiro","blackconfirmapag"]);
        const displayed = modelos.filter(model => allowed.has(model.name) && model.language === "pt_BR");
        for (const model of displayed) {
          modelsByKey91.set(model.key,model);
          const state = ({APPROVED:"Aprovado",PENDING:"Em análise",REJECTED:"Recusado",PAUSED:"Pausado",DISABLED:"Desativado"})[model.status] || model.status;
          models91.add(new Option(model.name+" · "+model.language+" · "+state,model.key));
          const modelButton = document.createElement("button");
          modelButton.type = "button";
          modelButton.className = "btn ghost";
          modelButton.textContent = model.name;
          modelButton.title = model.language+" · "+state;
          modelButton.dataset.modelo = model.key;
          modelButton.setAttribute("aria-pressed","false");
          modelButton.onclick = () => {
            models91.value = model.key;
            models91.dispatchEvent(new Event("change"));
          };
          modelButtons91.append(modelButton);
        }
        models91.dispatchEvent(new Event("change"));
        toolsStatus91.textContent = displayed.length ? displayed.length+" modelos no Atendimento." : "Nenhum modelo encontrado na Meta.";
      } catch (error) {if (contact91() === phone) toolsStatus91.textContent = error.message;}
      finally {syncTools91();}
    };
    let previewSequence91 = 0;
    models91.onchange = async () => {
      const sequence = ++previewSequence91;
      for (const button of modelButtons91.children) button.setAttribute("aria-pressed",String(button.dataset.modelo === models91.value));
      const model = modelsByKey91.get(models91.value);
      modelFields91.replaceChildren();
      modelOffer91.hidden = model?.destination !== "oferta";
      const availability = !model ? "" : model.destination === "oferta" ? "Envie pelo fluxo Oferta de janeiro."
        : model.destination === "fluxo" ? "Enviado automaticamente após EU QUERO."
        : model.manual ? "" : "Indisponível para envio manual neste painel.";
      modelPreview91.textContent = model ? [model.header,model.body,availability].filter(Boolean).join("\n\n") : "";
      if (model?.destination === "fluxo") {
        const phone = contact91();
        const contact = directory91.find(row => row.telefone === phone);
        modelPreview91.textContent = "Conferindo os dados da parcela…";
        try {
          const result = await api({action:"atendimento_previa_conferencia",telefone:phone,contrato:contact?.contrato || ""});
          if (sequence === previewSequence91 && contact91() === phone) {
            modelPreview91.textContent = [result.preview,result.contrato ? "Contrato "+result.contrato : "",availability].filter(Boolean).join("\n\n");
          }
        } catch (error) {
          if (sequence === previewSequence91 && contact91() === phone) modelPreview91.textContent = error.message;
        }
      }
      if (model?.manual) for (const field of model.fields) {
        const label = document.createElement("label");
        label.textContent = field.section === "media" ? "Link HTTPS do anexo" : field.section === "url" ? "Sufixo do botão "+(Number(field.name)+1)
          : (field.section === "header" ? "Cabeçalho " : "Mensagem ") + field.name;
        const value = document.createElement("input");
        value.name = field.key;
        value.maxLength = 500;
        if (field.section === "media") {value.type = "url";value.placeholder = "https://";}
        if (field.section === "header" || field.section === "body") {
          const contact = directory91.find(row => row.telefone === contact91());
          const known = {nome:contact?.nome,nome_cliente:contact?.nome,cliente:contact?.nome,telefone:contact?.telefone,
            contrato:contact?.contrato,email:contact?.email};
          if (Object.hasOwn(known,field.name.toLowerCase())) value.value = known[field.name.toLowerCase()] || "";

        }
        value.oninput = syncTools91;
        label.append(value);
        modelFields91.append(label);
      }
      syncTools91();
    };
    sendModel91.onclick = () => {
      if (sendModel91.disabled) return;
      const modelo = models91.value;
      const parametros = Object.fromEntries([...modelFields91.querySelectorAll("input")].map(field => [field.name,field.value]));
      void sendTool91("atendimento_modelo",async () => ({modelo,parametros}));
    };
  }

  const directoryPanel91 = $("deskDirectory91");
  const directoryFilters91 = $("deskContactFilters91");
  const folder91 = $("deskChatFolder91");
  const folderButtons91 = $("deskFoldersButtons91"), folderMenu91 = $("deskFoldersMenu91");
  const folderItems91 = [...folderButtons91.querySelectorAll("[data-desk-folder]")];
  const onlineBadge91 = $("deskOnline91"), onlineLabel91 = $("deskOnlineLabel91");
  let lastDeskSync91 = 0;
  function paintConnection91(state) {
    const direct = provider.value === "meta91";
    const january = $("showJanuaryDesk");
    january.hidden = provider.value === "meta11";
    if (january.hidden) {
      $("bussiDeskJanuary").hidden = true;
      january.setAttribute("aria-expanded","false");
    }
    soundButton91.hidden = !direct;
    bulkExport91.hidden = !direct;
    bulkStatus91.hidden = !direct;
    if (!direct) incomingNotice91.hidden = true;
    $("deskChannelNumber91").textContent = direct ? "(91) 92012-9392" : provider.value === "meta11" ? "(11) 5343-0399" : "Novus CRM";
    onlineBadge91.hidden = !direct;
    onlineBadge91.dataset.state = state;
    onlineLabel91.textContent = state === "online" ? "Online" : state === "offline" ? "Sem conexão" : "Sincronizando";
    onlineBadge91.title = lastDeskSync91 ? "Última sincronização: "+shortTime.format(new Date(lastDeskSync91))+" (Brasília)" : "";
  }
  function paintFolders91() {
    folderButtons91.hidden = false;
    const active = folderItems91.find(button => button.dataset.deskFolder === folder91.value);
    $("deskFoldersToggle91").textContent = active ? "Pastas · "+active.textContent : "Pastas";
    folderItems91.forEach(button => button.setAttribute("aria-pressed",String(button.dataset.deskFolder === folder91.value)));
  }
  for (const button of folderItems91) button.onclick = () => {
    folder91.value = button.dataset.deskFolder;
    folderMenu91.open = false;
    selectedFilter91 = "";
    search.value = "";
    try {localStorage.removeItem("bussi.desk91.label");} catch {}
    setDirectoryMode91(folder91.value === "ativa");
  };
  const archive91 = $("deskArchive91"), trash91 = $("deskTrash91"), restore91 = $("deskRestore91");
  let folderAction91 = false;
  const filterButtons91 = [...directoryFilters91.querySelectorAll("[data-desk-filter]")];
  const contract91 = $("deskContract91");
  const invoice91 = $("deskManualInvoice91");
  const activity91 = $("deskActivity91"), activityToggle91 = $("deskActivityToggle91");
  let activityPhone91 = "", activityKey91 = "";
  activityToggle91.onclick = () => {
    activity91.hidden = !activity91.hidden;
    activityToggle91.setAttribute("aria-expanded",String(!activity91.hidden));
  };
  function dateAndTime91(value) {
    const date = new Date(value ?? NaN);
    return Number.isFinite(date.valueOf()) ? timestamp.format(date) : "";
  }
  function paintActivity91(phone,state) {
    const entries = [
      state.oferta === "aceito" && [state.oferta_falhou ? "Falha na entrega da oferta" : "Oferta enviada",state.oferta_em],
      state.oferta_lida && ["Oferta visualizada",state.oferta_lida_em],
      state.resposta_em && ["Cliente respondeu EU QUERO",state.resposta_em],
      state.confirmacao_lida && ["Confirmação visualizada",state.confirmacao_lida_em],
      state.fatura_em && ["Fatura gerada",state.fatura_em],
    ].filter(Boolean);
    if (activityPhone91 !== phone) {
      activityPhone91 = phone;
      activity91.hidden = true;
      activityToggle91.setAttribute("aria-expanded","false");
    }
    activityToggle91.hidden = !entries.length;
    const key = JSON.stringify([phone,entries]);
    if (!entries.length) {
      activity91.hidden = true;
      activityToggle91.setAttribute("aria-expanded","false");
    }
    if (activityKey91 === key) return;
    activityKey91 = key;
    activity91.replaceChildren();
    entries.sort((left,right) => (left[1] || "").localeCompare(right[1] || ""));
    for (const [label,at] of entries) {
      const li = document.createElement("li");
      const title = document.createElement("strong");
      title.textContent = label;
      const time = document.createElement(at ? "time" : "span");
      if (at) time.dateTime = at;
      time.textContent = dateAndTime91(at) || "Hora indisponível";
      li.append(title,time);
      activity91.append(li);
    }
  }
  const invoiceResult91 = $("deskManualResult91");
  const invoiceUrl91 = $("deskManualUrl91");
  const invoiceStatus91 = $("deskManualStatus91");
  const profileAbout91 = $("deskProfileAbout91");
  const profileFile91 = $("deskProfileFile91");
  let selectedFilter91 = "", invoicePhone91 = "", metaPhoto91 = "";
  const directoryModeButton91 = $("deskModeContacts91");
  const chatsModeButton91 = $("deskModeChats91");
  const clientInfo91 = $("deskClientInfo91");
  const startSelected91 = $("deskStartSelected91");
  const closeSelected91 = $("deskCloseSelected91");
  const profileForm91 = $("deskProfileForm91");
  const profileName91 = $("deskProfileInput91");
  const signature91 = $("deskSignature91");
  const addSignature91 = $("deskUseSignature91");
  const profileStatus91 = $("deskProfileStatus91");
  const stageNames91 = {pronto:"Contratos prontos para disparar",em_andamento:"Em andamento",mensagem_entregue:"Entregue",visualizada_sem_resposta:"Visualizada sem resposta",sem_visualizacao_meta:"Sem leitura na Meta",enviado:"Enviado",respondeu:"Respondeu",mensagem_enviada:"Mensagem enviada",recebida_em_aberto:"Aguardando resposta",nao_lidas:"Não lidas",mensagem_com_erro:"Com erro",mensagem_visualizada:"Visualizada",falha:"Falha na oferta",aprovado:"Aprovado",encerrado:"Encerrado",fechado:"Contrato fechado",pago:"Pago"};
  const money91 = new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"});
  let directory91 = [], labels91 = new Map(), profile91 = {}, directoryMode91 = false, organizationBusy91 = false, organizationLoaded91 = false;
  try {selectedFilter91 = localStorage.getItem("bussi.desk91.label") || "";} catch {}
  if (!filterButtons91.some(button => button.dataset.deskFilter === selectedFilter91)) selectedFilter91 = "";
  function paintFilters91() {
    const menu = $("deskFilterMenu91");
    menu.hidden = directoryFilters91.hidden = provider.value !== "meta91";
    const active = filterButtons91.find(button => button.dataset.deskFilter === selectedFilter91);
    const toggle = $("deskFilterToggle91");
    toggle.textContent = active ? "Filtrar · " + [...active.childNodes].filter(node => node.nodeType === 3).map(node => node.textContent.trim()).join(" ") : "Filtrar";
    filterButtons91.forEach(button => button.setAttribute("aria-pressed",String(button.dataset.deskFilter === selectedFilter91)));
  }

  const businessPhoto91 = $("deskBusinessPhoto91");
  const businessSync91 = $("deskSyncBusiness91");
  const businessStatus91 = $("deskBusinessStatus91");
  let businessSynced91 = 0, businessBusy91 = false, returningPhone91 = "";
  try { returningPhone91 = localStorage.getItem("bussi.desk91.lastPhone") || ""; } catch {}

  async function syncBusiness91(force = false) {
    if (!api || provider.value !== "meta91" || businessBusy91 || (!force && Date.now()-businessSynced91 < 300000)) return;
    businessBusy91 = true;
    businessSync91.disabled = true;
    businessStatus91.textContent = "Sincronizando…";
    try {
      const profile = await api({action:"atendimento_perfil_whatsapp"});
      businessSynced91 = Date.now();
      $("deskBusinessName91").textContent = profile.nome || "Perfil comercial do WhatsApp";
      $("deskBusinessDetails91").textContent = [profile.telefone,profile.sobre,profile.descricao,profile.endereco,profile.email,...profile.sites]
        .filter(Boolean).join("\n");
      metaPhoto91 = profile.foto || "";
      businessPhoto91.src = profile91.foto || metaPhoto91 || "logo-bussi.svg";
      businessStatus91.textContent = profile.foto ? "Perfil sincronizado com a Meta." : "Perfil sincronizado. A Meta não retornou uma foto.";
    } catch (error) {
      businessStatus91.textContent = error.message;
    } finally {
      businessBusy91 = false;
      businessSync91.disabled = false;
    }
  }

  businessPhoto91.onerror = () => {
    if (businessPhoto91.getAttribute("src") !== "logo-bussi.svg") {
      businessPhoto91.src = "logo-bussi.svg";
      businessStatus91.textContent = "A foto não carregou. Use Sincronizar com WhatsApp para tentar novamente.";
    }
  };
  businessSync91.onclick = () => void syncBusiness91(true);

  function restoreConversation91() {
    if (provider.value !== "meta91" || selectedFilter91 === "nao_lidas" || selected || !returningPhone91 || !pane.classList.contains("active") || ["arquivar","lixeira","encerrada"].includes(labels91.get(returningPhone91)?.pasta)) return;
    const contact = contacts.find(item => item.telefone === returningPhone91) ||
      directory91.find(item => item.telefone === returningPhone91);
    if (contact) choose(contact);
  }

  function crmName91(contact) {
    const phone = contact.telefone;
    return (provider.value === "meta91" && directory91.find(item => item.telefone === phone)?.nome)
      || contact.nome || phone || "Contato";
  }

  const contactPhotos91 = new Map();
  const clientPhotoButton91 = $("deskClientPhoto91");
  const clientPhotoFile91 = $("deskClientPhotoFile91");
  const clientData91 = $("deskClientData91");
  let menuMessage91 = null;

  function showContactPhoto91(element,contact) {
    const name = crmName91(contact);
    const picture = provider.value === "meta91" ? contactPhotos91.get(contact.telefone) : null;
    if (!picture) {
      if (element.textContent !== initials(name) || element.firstElementChild) element.textContent = initials(name);
      return;
    }
    if (element.firstElementChild?.getAttribute("src") === picture) return;
    const image = document.createElement("img");
    image.alt = "";
    image.src = picture;
    image.onerror = () => {element.textContent = initials(name);};
    element.replaceChildren(image);
  }

  clientPhotoButton91.onclick = () => clientPhotoFile91.click();
  clientPhotoFile91.onchange = async () => {
    const phone = contact91(), file = clientPhotoFile91.files[0];
    clientPhotoFile91.value = "";
    if (!phone || !file) return;
    if (!["image/jpeg","image/png","image/webp"].includes(file.type) || file.size > 250 * 1024) {
      note.textContent = "Use uma foto JPG, PNG ou WebP de até 250 KB.";
      return;
    }
    clientPhotoButton91.disabled = true;
    try {
      const foto = "data:"+file.type+";base64,"+await mediaBase64(file);
      const result = await api({action:"atendimento_foto_contato",telefone:phone,foto});
      contactPhotos91.set(phone,result.foto);
      renderContacts();
      if (contact91() === phone) {
        renderClientInfo91();
        note.textContent = "Foto do contato salva.";
      }
    } catch (error) {if (contact91() === phone) note.textContent = error.message;}
    finally {clientPhotoButton91.disabled = false;}
  };

  const editPanel91 = $("deskEdit91"), editText91 = $("deskEditText91"), editSave91 = $("deskEditSave91");
  const replyPanel91 = $("deskReply91");
  let editTarget91, replyTarget91;

  function clearEdit91() {editTarget91 = null;editPanel91.hidden = true;editText91.value = "";}
  function clearReply91() {replyTarget91 = null;replyPanel91.hidden = true;$("deskReplyText91").textContent = "";}
  function renewDraft91() {
    const phone = contact91();
    if (phone) drafts.set(draftKey(phone),{text:input.value,pedido:crypto.randomUUID()});
  }
  $("deskEditCancel91").onclick = clearEdit91;
  $("deskReplyCancel91").onclick = () => {clearReply91();renewDraft91();};
  editSave91.onclick = async () => {
    const target = editTarget91, texto = editText91.value.trim();
    if (!target || target.phone !== contact91() || !texto) return;
    editSave91.disabled = true;
    try {
      await api({action:"atendimento_editar_mensagem",telefone:target.phone,id:target.id,texto});
      if (editTarget91 === target) {
        clearEdit91();
        note.textContent = "Edição salva no BUSSI.";
        await loadHistory();
        void loadContacts();
      }
    } catch (error) {if (editTarget91 === target) note.textContent = error.message;}
    finally {editSave91.disabled = false;}
  };

  function failureDetail91(code) {
    if (Number(code) === 130472) return "130472 · Destinatário em experimento de marketing da Meta";
    return code ? "Código Meta "+code : "";
  }

  const callsKey91 = "bussi.janeiro2027.ligacoes";
  function loadCalls91() {
    try {
      const saved = JSON.parse(localStorage.getItem(callsKey91) || "[]");
      return new Set(Array.isArray(saved) ? saved : []);
    } catch {return new Set();}
  }
  let calls91 = loadCalls91();
  function refreshCalls91() {calls91 = loadCalls91();renderContacts();}
  window.addEventListener("bussi:january-calls",refreshCalls91);
  window.addEventListener("storage",event => {if (event.key === callsKey91) refreshCalls91();});

  function labelsFor91(contact) {
    const state = labels91.get(contact.telefone) || {};
    const labels = [];
    if (calls91.has(contact.telefone)) labels.push("ligacoes");
    if (organizationLoaded91 && contact.oferta && !state.oferta && !state.encerrado && !state.fechado && !state.pago) labels.push("pronto");
    if (state.oferta_falhou) labels.push("falha");
    else if (state.oferta === "aceito") labels.push("enviado");
    if (state.aprovado) labels.push("aprovado");
    if (state.respondeu) labels.push("respondeu");
    if (!state.encerrado && (state.respondeu || state.recebida_em_aberto)) labels.push("em_andamento");
    if (state.mensagem_entregue) labels.push("mensagem_entregue");
    if (state.visualizada_sem_resposta) labels.push("visualizada_sem_resposta");
    if (state.sem_visualizacao_meta) labels.push("sem_visualizacao_meta");
    if (Number(state.nao_lidas) > 0) labels.push("nao_lidas");
    if (state.mensagem_enviada) labels.push("mensagem_enviada");
    if (state.recebida_em_aberto) labels.push("recebida_em_aberto");
    if (state.mensagem_com_erro) labels.push("mensagem_com_erro");
    if (state.mensagem_visualizada) labels.push("mensagem_visualizada");
    if (state.encerrado) labels.push("encerrado");
    if (state.fechado) labels.push("fechado");
    if (state.pago) labels.push("pago");
    return labels;
  }

  const offerToggle91 = $("deskPrepareOffer91"), offerPanel91 = $("deskDirectOffer91");
  const offerSummary91 = $("deskDirectOfferSummary91"), offerStatus91 = $("deskDirectOfferStatus91");
  const offerSend91 = $("deskDirectOfferSend91");
  let preparedOffer91;
  function closeDirectOffer91() {
    preparedOffer91 = null;
    offerPanel91.hidden = true;
    offerToggle91.setAttribute("aria-expanded","false");
  }
  offerToggle91.onclick = () => {
    if (!offerPanel91.hidden) {closeDirectOffer91();return;}
    const registration = directory91.find(row => row.telefone === contact91());
    const offer = registration?.oferta;
    if (!offer) return;
    preparedOffer91 = offer;
    offerSummary91.textContent = [offer.nome,offer.telefone,"Contrato "+offer.contrato,
      money91.format(offer.original/100)+" → "+money91.format(offer.desconto/100)].join(" · ");
    offerStatus91.textContent = "";
    offerPanel91.hidden = false;
    offerToggle91.setAttribute("aria-expanded","true");
  };
  $("deskDirectOfferCancel91").onclick = closeDirectOffer91;
  offerSend91.onclick = async () => {
    const offer = preparedOffer91;
    if (!offer || offer.telefone !== contact91() || offerSend91.disabled) return;
    offerSend91.disabled = true;
    offerStatus91.textContent = "Conferindo cadastro e enviando…";
    try {
      const result = await api({action:"janeiro_enviar",...offer,consentimento:true});
      if (preparedOffer91 !== offer) return;
      offerStatus91.textContent = ({aceito:"Oferta aceita pela Meta.",ja_registrado:"Já existe uma oferta para este contato.",
        recusado:"A Meta recusou o envio.",incerto:"Envio a confirmar. Consulte o acompanhamento."})[result.status] || "Confira o acompanhamento.";
      await refreshOrganization91();
      await loadHistory();
    } catch (error) {
      if (preparedOffer91 === offer) offerStatus91.textContent = error.message;
    } finally {offerSend91.disabled = false;}
  };

  const confirmDirect91 = $("deskConfirmDirect91"), confirmPanel91 = $("deskConfirmPreview91"), confirmText91 = $("deskConfirmText91");
  let confirmPhone91 = "", confirmSeq91 = 0;
  function hideConfirmation91() {
    ++confirmSeq91;
    confirmPanel91.hidden = true;
    confirmDirect91.setAttribute("aria-expanded","false");
  }
  confirmDirect91.onclick = async () => {
    if (!confirmPanel91.hidden) {hideConfirmation91();return;}
    const phone = contact91();
    if (!phone) return;
    const sequence = ++confirmSeq91;
    const registration = directory91.find(row => row.telefone === phone);
    confirmPanel91.hidden = false;
    confirmDirect91.setAttribute("aria-expanded","true");
    confirmText91.textContent = "Conferindo os dados da parcela…";
    try {
      const result = await api({action:"atendimento_previa_conferencia",telefone:phone,contrato:registration?.contrato || ""});
      if (sequence !== confirmSeq91 || contact91() !== phone) return;
      confirmText91.textContent = [result.preview,result.contrato ? "Contrato "+result.contrato : ""].filter(Boolean).join("\n\n");
    } catch (error) {
      if (sequence === confirmSeq91 && contact91() === phone) confirmText91.textContent = error.message;
    }
  };

  function renderClientInfo91() {
    const phone = contact91();
    clientInfo91.hidden = !phone;
    exportConversation91.hidden = !phone;
    if (phone !== confirmPhone91) {confirmPhone91 = phone;hideConfirmation91();}
    if (preparedOffer91 && preparedOffer91.telefone !== phone) closeDirectOffer91();
    if (!phone) return;
    const state = labels91.get(phone) || {};
    paintActivity91(phone,state);
    archive91.hidden = !organizationLoaded91 || state.pasta === "arquivar" || state.pasta === "lixeira" || state.encerrado;
    trash91.hidden = !organizationLoaded91 || state.pasta === "lixeira" || state.encerrado;
    restore91.hidden = !organizationLoaded91 || !["arquivar","lixeira"].includes(state.pasta);
    const currentName = crmName91(selected);
    $("bussiDeskContact").textContent = currentName;
    showContactPhoto91($("deskContactAvatar91"),selected);
    const registration = directory91.find(contact => contact.telefone === phone);
    const offer = registration?.oferta;
    offerToggle91.hidden = !offer || Boolean(state.oferta);
    confirmDirect91.hidden = !offer && state.oferta !== "aceito";
    clientPhotoButton91.hidden = false;
    clientData91.textContent = [registration?.contrato ? "Contrato "+registration.contrato : "",registration?.email].filter(Boolean).join(" · ");
    $("deskClientInvoice91").textContent = !organizationLoaded91 ? "Consultando fatura…" : state.numero
      ? "Fatura "+String(state.numero).padStart(4,"0")+" · "+(state.pago ? "Paga" : state.situacao || "Gerada") + (state.fatura_em ? " · " + dateAndTime91(state.fatura_em) : "")
      : "Sem fatura de janeiro gerada";
    const values = (original,desconto) => money91.format(original/100)+" → "+money91.format(desconto/100);
    $("deskClientOffer91").textContent = state.oferta_falhou
      ? ["Falha na entrega da oferta",failureDetail91(state.oferta_erro)].filter(Boolean).join(" · ")
      : state.oferta === "aceito"
      ? "Oferta enviada · "+values(state.original,state.desconto)
      : offer ? "Janeiro · Contrato "+offer.contrato+" · "+values(offer.original,offer.desconto)
        : "Cadastro sem oferta elegível";
    startSelected91.hidden = !directoryMode91;
    closeSelected91.hidden = !organizationLoaded91;
    contract91.hidden = !organizationLoaded91;
    contract91.textContent = state.fechado ? "Contrato fechado" : "Marcar contrato fechado";
    contract91.setAttribute("aria-pressed",String(Boolean(state.fechado)));
    invoice91.hidden = !offer && !state.numero;
    invoice91.textContent = state.numero ? "Obter link da fatura" : "Gerar fatura manual";
    if (invoicePhone91 !== phone) {
      invoicePhone91 = phone;
      invoiceResult91.hidden = true;
      invoiceUrl91.value = "";
      invoiceStatus91.textContent = "";
    }
    closeSelected91.textContent = state.encerrado ? "Reabrir atendimento" : "Encerrar atendimento";
    addSignature91.hidden = !profile91.assinatura || !canReply;
  }

  const soundButton91 = $("deskNotifySound91");
  const incomingNotice91 = $("deskIncomingNotice91");
  const exportConversation91 = $("deskExportConversation91");
  const bulkExport91 = $("deskBulkExport91"), bulkStatus91 = $("deskBulkExportStatus91");
  let audio91, soundEnabled91 = true, lastIncomingId91 = null, incomingTimeout91;

  function playIncomingSound91() {
    if (audio91?.state !== "running") return;
    const oscillator = audio91.createOscillator(), gain = audio91.createGain(), now = audio91.currentTime;
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(680,now);
    oscillator.frequency.setValueAtTime(910,now+0.12);
    gain.gain.setValueAtTime(0.075,now);
    gain.gain.exponentialRampToValueAtTime(0.001,now+0.28);
    oscillator.connect(gain).connect(audio91.destination);
    oscillator.start(now);
    oscillator.stop(now+0.3);
  }
  function enableSound91() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || audio91?.state === "running") return;
    try {
      audio91 ??= new Audio();
      void audio91.resume().catch(() => {});
    } catch {}
  }
  function unlockSound91(event) {
    if (!event.isTrusted) return;
    enableSound91();
  }
  document.addEventListener("pointerdown",unlockSound91,true);
  document.addEventListener("keydown",unlockSound91,true);
  soundButton91.onclick = async () => {
    enableSound91();
    try {await audio91?.resume();} catch {}
    if (audio91?.state === "running") playIncomingSound91();
  };
  function updateIncomingNotice91(value) {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id < 0) return;
    if (lastIncomingId91 !== null && id > lastIncomingId91 && provider.value === "meta91") {
      incomingNotice91.hidden = false;
      clearTimeout(incomingTimeout91);
      incomingTimeout91 = setTimeout(() => {incomingNotice91.hidden = true;},8000);
      if (soundEnabled91) playIncomingSound91();
    }
    lastIncomingId91 = Math.max(lastIncomingId91 ?? 0,id);
  }

  function conversationCsvCell91(value) {
    let text = String(value ?? "");
    if (/^[\s\u0000-\u001f]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"','""') + '"';
  }

  const conversationHeaders91 = ["Cliente","Telefone","Contrato","E-mail","Data e hora (Brasília)","Remetente","Tipo","Mensagem","Citação","Situação"];

  async function readExportMessages91(action,phone) {
    const all = new Map();
    let before = null;
    do {
      if (provider.value !== "meta91") throw Error("Exportação interrompida ao trocar de canal.");
      const page = await api({action,...(phone ? {telefone:phone} : {}),antes:before});
      for (const message of page.mensagens) all.set(message.id,message);
      if (!page.mais) break;
      const cursor = Math.min(...page.mensagens.map(message => Number(message.id)));
      if (!Number.isSafeInteger(cursor) || (before !== null && cursor >= before)) throw Error("Não foi possível ler todo o histórico.");
      before = cursor;
    } while (true);
    return [...all.values()];
  }

  function messageCsvFields91(m) {
    return [dateAndTime91(m.ocorrido_em),m.direcao === "entrada" ? "Cliente" : "BUSSI",m.tipo,
      m.apagada ? "Mensagem apagada" : m.texto,m.apagada ? "" : m.citacao,states[m.estado] || ""];
  }
  function chronological91(a,b) {
    return a.ocorrido_em.localeCompare(b.ocorrido_em) || a.id-b.id;
  }
  function downloadConversationCsv91(rows,name) {
    const csv = "\ufeff"+rows.map(row => row.map(conversationCsvCell91).join(";")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url),3000);
  }

  exportConversation91.onclick = async () => {
    const phone = contact91();
    if (!phone || exportConversation91.disabled) return;
    const contact = directory91.find(row => row.telefone === phone);
    const data = [crmName91(selected),phone,contact?.contrato,contact?.email];
    exportConversation91.disabled = true;
    try {
      const all = (await readExportMessages91("atendimento_historico",phone)).sort(chronological91);
      downloadConversationCsv91([conversationHeaders91,...(all.length ? all.map(m => [...data,...messageCsvFields91(m)]) : [data])],"conversa-bussi-"+phone.replace(/\D/g,"")+".csv");
      if (contact91() === phone) note.textContent = "Conversa exportada.";
    } catch (error) {if (contact91() === phone) note.textContent = error.message;}
    finally {exportConversation91.disabled = false;}
  };

  const bulkExportButtons91 = [...bulkExport91.querySelectorAll("[data-export-type91]")];
  const exportNames91 = {todas:"todas",mensagem_enviada:"enviadas",respondeu:"responderam",encerrado:"finalizadas",mensagem_com_erro:"com-erros"};
  const exportFolders91 = {ativa:"Ativas",arquivar:"Arquivadas",encerrada:"Encerradas",lixeira:"Lixeira"};
  let bulkExporting91 = false;

  async function exportConversationsByType91(type) {
    if (provider.value !== "meta91" || bulkExporting91 || !api || !Object.hasOwn(exportNames91,type)) return;
    bulkExporting91 = true;
    bulkExport91.open = false;
    bulkExportButtons91.forEach(button => {button.disabled=true;});
    bulkStatus91.textContent = "Preparando planilha…";
    try {
      const organization = type === "todas" ? null : await api({action:"atendimento_organizacao"});
      const matches = organization ? new Map(organization.contatos.filter(contact => contact[type] === true)
        .map(contact => [contact.telefone,contact])) : null;
      if (matches && !matches.size) {
        bulkStatus91.textContent = "Nenhuma conversa neste tipo.";
        return;
      }
      const history = await readExportMessages91("atendimento_exportar_conversas");
      const all = matches ? history.filter(message => matches.has(message.telefone)) : history;
      if (!all.length && !matches?.size) {bulkStatus91.textContent = "Nenhuma conversa para exportar.";return;}
      const customers = new Map(directory91.map(contact => [contact.telefone,contact]));
      const names = new Map(), included = new Set();
      for (const row of all) if (row.contato && !names.has(row.telefone)) names.set(row.telefone,row.contato);
      const customerFields = phone => {
        const contact = customers.get(phone);
        return [contact?.nome || names.get(phone) || matches?.get(phone)?.nome_whatsapp || phone,phone,contact?.contrato,contact?.email];
      };
      const rows = [[...conversationHeaders91,"Pasta"]];
      all.sort((a,b) => a.telefone.localeCompare(b.telefone) || chronological91(a,b));
      for (const m of all) {
        included.add(m.telefone);
        rows.push([...customerFields(m.telefone),...messageCsvFields91(m),exportFolders91[labels91.get(m.telefone)?.pasta || m.pasta] || ""]);
      }
      if (matches) for (const [phone,contact] of matches) {
        if (!included.has(phone)) rows.push([...customerFields(phone),"","","","","","",exportFolders91[contact.pasta] || ""]);
      }
      downloadConversationCsv91(rows,"conversas-bussi-91-"+exportNames91[type]+".csv");
      bulkStatus91.textContent = "Planilha exportada.";
    } catch (error) {bulkStatus91.textContent = error.message;}
    finally {
      bulkExporting91 = false;
      bulkExportButtons91.forEach(button => {button.disabled=false;});
    }
  }

  for (const button of bulkExportButtons91) button.onclick = () => void exportConversationsByType91(button.dataset.exportType91);

  async function refreshOrganization91() {
    if (!api || provider.value !== "meta91" || organizationBusy91) return;
    organizationBusy91 = true;
    try {
      const result = await api({action:"atendimento_organizacao"});
      updateIncomingNotice91(result.ultima_entrada_id);
      lastDeskSync91 = Date.now();
      paintConnection91("online");
      labels91 = new Map(result.contatos.map(state => [state.telefone,state]));
      organizationLoaded91 = true;
      profile91 = result.perfil;
      businessPhoto91.src = profile91.foto || metaPhoto91 || "logo-bussi.svg";
      $("deskProfileName91").textContent = profile91.nome ? " · "+profile91.nome : "";
      if (!profileForm91.contains(document.activeElement) && !$("deskProfile91").open) {
        profileName91.value = profile91.nome || "";
        signature91.value = profile91.assinatura || "";
        profileAbout91.value = profile91.status || "";
      }
      renderContacts();
      renderClientInfo91();
    } catch (error) {
      paintConnection91("offline");
      if (!organizationLoaded91) $("bussiDeskListStatus").textContent = error.message;
    } finally {organizationBusy91 = false;}
  }

  function setDirectoryMode91(enabled) {
    directoryMode91 = enabled;
    try {localStorage.setItem("bussi.desk91.directory",String(enabled));} catch {}
    paintFilters91();
    paintFolders91();
    directoryModeButton91.setAttribute("aria-pressed",String(folder91.value === "todos"));
    chatsModeButton91.setAttribute("aria-pressed",String(!enabled));
    hasMoreContacts = false;
    if (enabled) {renderContacts();renderClientInfo91();}
    void loadContacts();
  }

  directoryModeButton91.onclick = () => {
    folder91.value = "todos";
    selectedFilter91 = "";
    search.value = "";
    folderMenu91.open = false;
    try {localStorage.removeItem("bussi.desk91.label");} catch {}
    setDirectoryMode91(true);
  };
  chatsModeButton91.onclick = () => setDirectoryMode91(false);
  function folderCount91(folder, label) {
    return [...labels91.values()].filter(item => (item.pasta || "ativa") === folder && item[label]).length;
  }

  for (const button of filterButtons91) button.onclick = () => {
    const label = button.dataset.deskFilter;
    selectedFilter91 = selectedFilter91 === label ? "" : label;
    $("deskFilterMenu91").open = false;
    $("deskFilterToggle91").focus();
    try {localStorage.setItem("bussi.desk91.label",selectedFilter91);} catch {}
    if (selectedFilter91 === "encerrado" && folder91.value !== "encerrada") {
      folder91.value = "encerrada";
      setDirectoryMode91(false);
      return;
    }
    const showArchived = ["mensagem_com_erro","mensagem_visualizada","visualizada_sem_resposta","sem_visualizacao_meta"].includes(selectedFilter91) &&
      !folderCount91("ativa",selectedFilter91) && folderCount91("arquivar",selectedFilter91);
    if (folder91.value === "ativa" && showArchived) {
      folder91.value = "arquivar";
      setDirectoryMode91(false);
      return;
    }
    paintFilters91();
    renderContacts();
  };
  $("deskProfile91").addEventListener("toggle",() => {
    if (!$("deskProfile91").open) return;
    void syncBusiness91();
    profileName91.value = profile91.nome || "";
    signature91.value = profile91.assinatura || "";
    profileAbout91.value = profile91.status || "";
  });
  profileForm91.onsubmit = async event => {
    event.preventDefault();
    if (provider.value !== "meta91" || !api) {profileStatus91.textContent = "Selecione o canal 91.";return;}
    try {
      const nome = profileName91.value.trim(), assinatura = signature91.value.trim();
      const status = profileAbout91.value.trim();
      const file = profileFile91.files[0];
      let foto;
      if (file) {
        if (!["image/jpeg","image/png","image/webp"].includes(file.type) || file.size > 250 * 1024) {
          throw Error("Use uma foto JPG, PNG ou WebP de até 250 KB.");
        }
        foto = "data:"+file.type+";base64,"+await mediaBase64(file);
      }
      await api({action:"atendimento_perfil",nome,assinatura,status,...(foto ? {foto} : {})});
      profile91 = {...profile91,nome,assinatura,status,...(foto ? {foto} : {})};
      businessPhoto91.src = profile91.foto || metaPhoto91 || "logo-bussi.svg";
      profileFile91.value = "";
      $("deskProfileName91").textContent = nome ? " · "+nome : "";
      profileStatus91.textContent = "Perfil salvo.";
      renderClientInfo91();
    } catch (error) {profileStatus91.textContent = error.message;}
  };
  addSignature91.onclick = () => {
    input.value += (input.value ? "\n\n" : "") + (profile91.assinatura || "");
    input.dispatchEvent(new Event("input"));
    input.focus();
  };
  startSelected91.onclick = () => {
    if (!contact91()) return;
    if (!offerToggle91.hidden && offerPanel91.hidden) offerToggle91.click();
    else if (!confirmDirect91.hidden && confirmPanel91.hidden) confirmDirect91.click();
    else if (canReply) input.focus();
  };
  closeSelected91.onclick = async () => {
    const phone = contact91();
    if (!phone) return;
    const state = labels91.get(phone);
    closeSelected91.disabled = true;
    try {
      await api({action:state?.encerrado ? "atendimento_reabrir" : "atendimento_encerrar",telefone:phone});
      const folder = state?.encerrado ? "ativa" : "encerrada";
      labels91.set(phone,{...state,telefone:phone,encerrado:!state?.encerrado,pasta:folder});
      folderItems91.find(button => button.dataset.deskFolder === folder)?.click();
      renderClientInfo91();
      await refreshOrganization91();
    } catch (error) {note.textContent = error.message;}
    finally {closeSelected91.disabled = false;}
  };

  contract91.onclick = async () => {
    const phone = contact91();
    if (!phone) return;
    contract91.disabled = true;
    try {
      await api({action:labels91.get(phone)?.fechado ? "atendimento_contrato_reabrir" : "atendimento_contrato_fechar",telefone:phone});
      await refreshOrganization91();
    } catch (error) {note.textContent = error.message;}
    finally {contract91.disabled = false;}
  };

  invoice91.onclick = async () => {
    const phone = contact91();
    const offer = directory91.find(contact => contact.telefone === phone)?.oferta;
    if (!phone || (!offer && !labels91.get(phone)?.numero)) return;
    invoice91.disabled = true;
    invoiceResult91.hidden = false;
    invoiceUrl91.value = "";
    $("deskCopyInvoice91").disabled = true;
    invoiceStatus91.textContent = "Consultando fatura…";
    try {
      const result = await api({action:"atendimento_fatura_manual",telefone:phone,contrato:offer?.contrato || ""});
      if (contact91() !== phone) return;
      invoiceUrl91.value = result.url;
      $("deskCopyInvoice91").disabled = false;
      invoiceStatus91.textContent = result.existente ? (result.vigente === false ? "Link original da fatura. O prazo de pagamento expirou." : "Link da fatura existente.") : "Fatura gerada. Copie o link para encaminhar.";
      await refreshOrganization91();
    } catch (error) {if (contact91() === phone) invoiceStatus91.textContent = error.message;}
    finally {invoice91.disabled = false;}
  };
  $("deskCopyInvoice91").onclick = async () => {
    if (!invoiceUrl91.value) return;
    try {await navigator.clipboard.writeText(invoiceUrl91.value);invoiceStatus91.textContent = "Link copiado.";}
    catch {invoiceUrl91.focus();invoiceUrl91.select();invoiceStatus91.textContent = "Copie o link selecionado.";}
  };

  window.addEventListener("offline",() => paintConnection91("offline"));
  window.addEventListener("online",() => {paintConnection91("pending");void refreshOrganization91();});
  for (const [button, action, message] of [
    [archive91,"atendimento_arquivar","Conversa arquivada."],
    [trash91,"atendimento_lixeira","Conversa movida para a lixeira."],
    [restore91,"atendimento_restaurar","Conversa restaurada."],
  ]) {
    button.onclick = async () => {
      const phone = contact91();
      if (!phone || folderAction91) return;
      folderAction91 = true;
      button.disabled = true;
      try {
        await api({action,telefone:phone});
        const state = labels91.get(phone) || {telefone:phone};
        const pasta = action === "atendimento_arquivar" ? "arquivar" : action === "atendimento_lixeira" ? "lixeira" : "ativa";
        if (contact91() === phone) {
          note.textContent = message;
          if (pasta !== "ativa") {
            returningPhone91 = "";
            try {localStorage.removeItem("bussi.desk91.lastPhone");} catch {}
          }
        }
        labels91.set(phone,{...state,pasta});
        renderContacts();
        renderClientInfo91();
        await refreshOrganization91();
      } catch (error) {if (contact91() === phone) note.textContent = error.message;}
      finally {folderAction91 = false;button.disabled = false;}
    };
  }

  function initials(name) {
    const words = name.trim().split(/\s+/);
    return /^[+\d]+$/.test(name) ? name.slice(-2) : words.slice(0,2).map(word => Array.from(word)[0]).join("").toUpperCase();
  }

  let threadActionBusy91 = false;
  async function runThreadAction91(contact, action) {
    if (!api || threadActionBusy91 || provider.value !== "meta91") return;
    const phone = contact.telefone;
    const current = labels91.get(phone) || {telefone:phone};
    threadActionBusy91 = true;
    try {
      if (action === "continuar") {
        if (["arquivar","lixeira"].includes(current.pasta)) await api({action:"atendimento_restaurar",telefone:phone});
        if (current.encerrado) await api({action:"atendimento_reabrir",telefone:phone});
        labels91.set(phone,{...current,pasta:"ativa",encerrado:false});
        if (current.encerrado) folderItems91.find(button => button.dataset.deskFolder === "ativa")?.click();
        choose(contact);
        if (!input.disabled) input.focus();
      } else {
        const request = {encerrar:"atendimento_encerrar",arquivar:"atendimento_arquivar",apagar:"atendimento_lixeira"}[action];
        await api({action:request,telefone:phone});
        labels91.set(phone,{...current,...(action === "encerrar"
          ? {encerrado:true,pasta:"encerrada"} : {pasta:action === "apagar" ? "lixeira" : "arquivar"})});
        if (action === "encerrar") folderItems91.find(button => button.dataset.deskFolder === "encerrada")?.click();
      }
      renderContacts();
      renderClientInfo91();
      await refreshOrganization91();
    } catch (error) {
      $("bussiDeskListStatus").textContent = error.message;
    } finally {threadActionBusy91 = false;}
  }

  function paintFilterCounts91() {
    if (provider.value !== "meta91") return;
    const currentFolder = folder91.value;
    const entries = new Map([...labels91.values()].map(item => [item.telefone,{telefone:item.telefone}]));
    for (const contact of directory91) entries.set(contact.telefone,contact);
    const counts = new Map();
    for (const contact of entries.values()) {
      if (currentFolder !== "todos" && (labels91.get(contact.telefone)?.pasta || "ativa") !== currentFolder) continue;
      for (const label of labelsFor91(contact)) counts.set(label,(counts.get(label) || 0)+1);
    }
    for (const button of filterButtons91) {
      let badge = button.querySelector(".bussi-desk-filter-count");
      if (!badge) {
        badge = document.createElement("small");
        badge.className = "bussi-desk-filter-count";
        badge.setAttribute("aria-hidden","true");
        button.append(badge);
      }
      const closed = button.dataset.deskFilter === "encerrado";
      const count = button.dataset.deskFilter === "ligacoes" ? calls91.size : closed ? folderCount91("encerrada","encerrado") : counts.get(button.dataset.deskFilter) || 0;
      badge.textContent = organizationLoaded91 ? String(count) : "–";
      button.setAttribute("aria-description",organizationLoaded91 ? count+(closed ? " conversas encerradas" : " nesta pasta") : "Carregando quantidade");
    }
  }

  function renderContacts() {
    paintFilterCounts91();
    const previousScroll = threadBox.scrollTop;
    const openThread = threadBox.querySelector(".bussi-desk-thread-menu[open]")?.dataset.phone;
    threadBox.replaceChildren();
    const query = search.value.trim().toLocaleLowerCase("pt-BR");
    const selectedLabel = selectedFilter91;
    const matches = contact => !query || crmName91(contact).toLocaleLowerCase("pt-BR").includes(query) || contact.telefone?.includes(query);
    let rows = contacts;
    if (provider.value === "meta91") {
      if (selectedLabel === "ligacoes" || directoryMode91) {
        const combined = new Map(contacts.map(contact => [contact.telefone,contact]));
        for (const contact of directory91) combined.set(contact.telefone,{...combined.get(contact.telefone),...contact});
        rows = [...combined.values()].filter(contact => matches(contact) && (!selectedLabel || labelsFor91(contact).includes(selectedLabel))
          && (selectedLabel === "ligacoes" || folder91.value === "todos" || !["arquivar","lixeira","encerrada"].includes(labels91.get(contact.telefone)?.pasta)));
      } else if (folder91.value === "ativa") {
        rows = contacts.filter(contact => !["arquivar","lixeira","encerrada"].includes(labels91.get(contact.telefone)?.pasta));
      } else {
        rows = [...labels91.values()].filter(item => item.pasta === folder91.value)
          .map(item => ({telefone:item.telefone,nome:item.nome_whatsapp || item.telefone,texto:item.ultima_mensagem || "",
            ocorrido_em:item.ultima_em,direcao:item.direcao})).filter(contact => matches(contact) &&
            (!selectedLabel || labelsFor91(directory91.find(item => item.telefone === contact.telefone) || contact).includes(selectedLabel)))
          .sort((left,right) => (right.ocorrido_em || "").localeCompare(left.ocorrido_em || ""));
      }
      const archivedMatches = ["mensagem_com_erro","mensagem_visualizada","visualizada_sem_resposta","sem_visualizacao_meta"].includes(selectedLabel) && folder91.value !== "arquivar"
        ? folderCount91("arquivar",selectedLabel) : 0;
      $("bussiDeskListStatus").textContent = rows.length ? "" : archivedMatches
        ? "Veja "+archivedMatches+" em Arquivadas."
        : "Nenhuma conversa ou contato nesta lista.";
    }
    for (const contact of rows) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "bussi-desk-thread";
      if (provider.value === "meta91" && (contact.ultima_saida_em || labels91.get(contact.telefone)?.oferta === "aceito")) item.classList.add("has-sent");
      item.setAttribute("aria-pressed",String(contactKey(contact) === contactKey(selected)));
      const avatar = document.createElement("span");
      avatar.className = "bussi-desk-avatar";
      showContactPhoto91(avatar,contact);
      const details = document.createElement("span");
      const nameLine = document.createElement("span");
      nameLine.className = "bussi-desk-thread-name";
      const name = document.createElement("strong");
      name.textContent = crmName91(contact);
      nameLine.append(name);
      const text = document.createElement("small");
      const known = directory91.find(row => row.telefone === contact.telefone);
      text.textContent = contact.texto ? (contact.direcao === "saida" ? "Você: " : "") + contact.texto : contact.telefone || "";
      if (provider.value === "meta91") {
        const labels = new Set(labelsFor91(known || contact));
        const priority = ["fechado","encerrado","em_andamento","mensagem_com_erro","visualizada_sem_resposta",
          "mensagem_visualizada","sem_visualizacao_meta","mensagem_entregue","enviado","pronto"];
        const status = priority.find(key => labels.has(key));
        const filter = filterButtons91.find(button => button.dataset.deskFilter === status);
        const label = filter ? [...filter.childNodes].filter(node => node.nodeType === 3)
          .map(node => node.textContent.trim()).join(" ") : "Sem status";
        const dot = document.createElement("span");
        dot.className = "bussi-desk-leading-status";
        dot.dataset.deskFilter = status || "sem_status";
        dot.title = label;
        dot.setAttribute("aria-hidden","true");
        nameLine.append(dot);
        item.setAttribute("aria-description",label);
      }
      const when = document.createElement("time");
      when.dateTime = contact.ocorrido_em;
      when.textContent = contact.ocorrido_em ? shortTime.format(new Date(contact.ocorrido_em)) : "";
      details.append(nameLine,text);
      if (provider.value === "meta91" && contact.ultima_saida_em && states[contact.ultima_saida_estado]) {
        const delivery = document.createElement("small");
        const viewed = contact.ultima_saida_estado === "read";
        const sent = shortTime.format(new Date(contact.ultima_saida_em));
        const readTime = viewed && contact.ultima_saida_estado_em ? shortTime.format(new Date(contact.ultima_saida_estado_em)) : "";
        delivery.className = "bussi-desk-thread-delivery";
        delivery.dataset.visualizada = String(viewed);
        delivery.textContent = "Último envio "+sent+" · "+(viewed ? "Visualizada" : states[contact.ultima_saida_estado])+(readTime ? " às "+readTime : "");
        if (contact.ultima_saida_estado === "failed") {
          delivery.classList.add("has-failure");
          const failure = failureDetail91(contact.ultima_saida_erro);
          if (failure) delivery.textContent += " · "+failure;
        }
        details.append(delivery);
      }
      const unread = contact.nao_lidas ?? labels91.get(contact.telefone)?.nao_lidas ?? 0;
      if (unread > 0) {
        item.classList.add("has-unread");
        const badge = document.createElement("span");
        badge.className = "bussi-desk-unread";
        badge.textContent = String(unread);
        badge.setAttribute("aria-label",unread+" mensagens não lidas");
        when.append(badge);
      }
      item.append(avatar,details,when);
      item.addEventListener("click",() => choose(contact));
      if (provider.value !== "meta91" || !contact.ocorrido_em) {
        threadBox.append(item);
        continue;
      }
      const card = document.createElement("div");
      card.className = "bussi-desk-thread-card";
      const menu = document.createElement("details");
      menu.className = "bussi-desk-thread-menu";
      menu.dataset.phone = contact.telefone;
      menu.open = openThread === contact.telefone;
      const toggle = document.createElement("summary");
      toggle.textContent = "⌄";
      toggle.setAttribute("aria-label","Ações da conversa com "+crmName91(contact));
      toggle.title = "Ações da conversa";
      const panel = document.createElement("div");
      const status = labels91.get(contact.telefone) || {};
      for (const [id,label,available] of [
        ["continuar","Continuar atendimento",true],
        ["encerrar","Encerrar",!status.encerrado],
        ["arquivar","Arquivar",!status.encerrado && status.pasta !== "arquivar" && status.pasta !== "lixeira"],
        ["apagar","Apagar",!status.encerrado && status.pasta !== "lixeira"],
      ]) {
        if (!available) continue;
        const action = document.createElement("button");
        action.type = "button";
        action.textContent = label;
        if (id === "apagar") {action.className = "is-danger";action.title = "Mover para a lixeira";}
        action.onclick = () => {menu.open = false;void runThreadAction91(contact,id);};
        panel.append(action);
      }
      menu.append(toggle,panel);
      card.append(item,menu);
      threadBox.append(card);
    }
    threadBox.scrollTop = previousScroll;
  }

  async function loadContacts(append = false) {
    if (provider.value === "meta91") void refreshOrganization91();
    if (provider.value === "meta91" && !["ativa","todos"].includes(folder91.value)) {renderContacts();restoreConversation91();return;}
    if (!api) return;
    const term = search.value.trim();
    const queryKey = JSON.stringify([provider.value,folder91.value,term]);
    if (loadingContactQuery?.key === queryKey || (append && (!hasMoreContacts || loadedContactQuery !== queryKey))) return;
    const request = {key:queryKey};
    loadingContactQuery = request;
    const seq = ++listSeq;
    const sameQuery = loadedContactQuery === queryKey;
    const page = append ? offset + 50 : 0;
    try {
      const found = provider.value === "meta91" && term && directory91.filter(contact => contact.nome.toLocaleLowerCase("pt-BR").includes(term.toLocaleLowerCase("pt-BR")));
      const result = await api({action:route("atendimento_lista","novus_lista"),busca:found?.length === 1 ? found[0].telefone : term,offset:page});
      if (seq !== listSeq || queryKey !== JSON.stringify([provider.value,folder91.value,search.value.trim()])) return;
      const keepPages = (append || (sameQuery && offset > 0)) && (append || result.mais);
      const ordered = append ? [...contacts,...result.conversas] :
        [...result.conversas,...(keepPages ? contacts : [])];
      const merged = new Map();
      for (const row of ordered) {
        if (append || !merged.has(contactKey(row))) merged.set(contactKey(row),row);
      }
      contacts = [...merged.values()];
      if (append || !keepPages) {
        offset = page;
        hasMoreContacts = Boolean(result.mais);
      }
      loadedContactQuery = queryKey;
      if (!sameQuery) threadBox.scrollTop = 0;
      restoreConversation91();
      renderContacts();
      if (provider.value !== "meta91") $("bussiDeskListStatus").textContent = contacts.length ? "" : "Nenhuma conversa encontrada.";
    } catch (error) {
      if (seq === listSeq) $("bussiDeskListStatus").textContent = error.message;
    } finally {
      if (loadingContactQuery === request) loadingContactQuery = null;
    }
  }

  function setComposer() {
    const novus = isNovus();
    syncTools91();
    renderClientInfo91();
    $("bussiDeskComposer").hidden = novus;
    $("bussiDeskOpenNovus").hidden = !novus;
    input.disabled = novus || !selected || !canReply;
    send.disabled = sending || input.disabled || !input.value.trim();
    $("bussiDeskWindow").classList.toggle("is-open", !novus && canReply);
    $("bussiDeskWindow").textContent = selected ? (novus ? "Somente consulta" : canReply ? "Atendimento aberto" : "Aguardando nova mensagem") : "";
    if (!novus && selected && !canReply && !note.textContent) note.textContent = "A resposta livre fica disponível por 24 horas após a última mensagem do cliente.";
  }

  const openImages91 = new Map();
  function addMessageImage91(bubble,item) {
    const phone = contact91();
    const key = phone+":"+item.id;
    if (item.apagada || item.tipo !== "image" || !phone) return;
    const picture = openImages91.get(key);
    if (picture) {
      const image = document.createElement("img");
      image.className = "bussi-desk-message-image";
      image.src = picture;
      image.alt = "Imagem da conversa";
      bubble.append(image);
      return;
    }
    if (!item.imagem_disponivel) {
      const notice = document.createElement("small");
      notice.className = "bussi-desk-image-note";
      notice.textContent = "Arquivo indisponível nesta mensagem.";
      bubble.append(notice);
      return;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn ghost bussi-desk-image-open";
    button.textContent = "Abrir imagem";
    button.onclick = async () => {
      button.disabled = true;
      button.textContent = "Abrindo imagem…";
      try {
        const result = await api({action:"atendimento_abrir_imagem",telefone:phone,id:item.id});
        if (contact91() !== phone || !chat.some(row => row.id === item.id && !row.apagada)) return;
        if (openImages91.size >= 4) openImages91.delete(openImages91.keys().next().value);
        openImages91.set(key,"data:"+result.mime+";base64,"+result.arquivo);
        renderMessages(false);
        messages.querySelector('[data-message-id="'+item.id+'"]')?.scrollIntoView({block:"nearest"});
      } catch (error) {
        if (contact91() === phone) note.textContent = error.message;
      } finally {
        button.disabled = false;
        button.textContent = "Abrir imagem";
      }
    };
    bubble.append(button);
  }

  function templateSummary91(item) {
    if (item.apagada || item.direcao !== "saida" || typeof item.texto !== "string") return null;
    const match = /^(Oferta de janeiro|Confirmação da parcela de janeiro) · (EU QUERO|GERAR FATURA \| FALAR COM ATENDENTE)$/.exec(item.texto.trim());
    if (!match) return null;
    const expected = match[1] === "Oferta de janeiro" ? "EU QUERO" : "GERAR FATURA | FALAR COM ATENDENTE";
    return match[2] === expected ? {title:match[1],buttons:match[2].split(" | ")} : null;
  }

  function appendMessageText91(element,text) {
    const value = typeof text === "string" ? text : "";
    const bold = /(?<![\p{L}\p{N}*])\*([^\s*](?:[^*\r\n]*[^\s*])?)\*(?![\p{L}\p{N}*])/gu;
    let cursor = 0;
    for (const match of value.matchAll(bold)) {
      element.append(value.slice(cursor,match.index));
      const emphasis = document.createElement("strong");
      emphasis.textContent = match[1];
      element.append(emphasis);
      cursor = match.index + match[0].length;
    }
    element.append(value.slice(cursor));
  }

  function renderMessages(scrollToEnd) {
    messages.replaceChildren();
    $("bussiDeskEmpty").hidden = chat.length > 0;
    $("bussiDeskEmpty").textContent = selected ? "Nenhuma mensagem nova foi registrada para este contato." : "Escolha um contato na lista para ler e responder.";
    let previousDate = "";
    const ordered = [...chat].sort((a,b) => Date.parse(a.ocorrido_em)-Date.parse(b.ocorrido_em) || a.id-b.id);
    for (const item of ordered) {
      const stamp = timestamp.format(new Date(item.ocorrido_em));
      const day = stamp.split(",")[0];
      if (day !== previousDate) {
        const divider = document.createElement("p");
        divider.className = "bussi-desk-date";
        divider.textContent = day;
        messages.append(divider);
        previousDate = day;
      }
      const bubble = document.createElement("div");
      bubble.className = "bussi-desk-bubble" + (item.direcao === "saida" ? " outbound" : "");
      const content = document.createElement("p");
      const display = provider.value === "meta91" && !item.apagada && !item.editada_em ? item.modelo_exibicao : null;
      const preview = display || (provider.value === "meta91" ? templateSummary91(item) : null);
      appendMessageText91(content,item.apagada ? "Mensagem apagada" : preview?.body ?? preview?.title ?? item.texto);
      if (display?.header) {
        const heading = document.createElement("strong");
        heading.className = "bussi-desk-template-heading";
        appendMessageText91(heading,display.header);
        bubble.append(heading);
      }
      bubble.classList.toggle("is-deleted",Boolean(item.apagada));
      const footer = document.createElement("small");
      const state = item.direcao === "saida" ? states[item.estado] : "";
      const time = item.estado_em ? shortTime.format(new Date(item.estado_em)) : "";
      footer.textContent = shortTime.format(new Date(item.ocorrido_em)) + (state ? " · "+state+(time ? " às "+time : "") : "");
      if (item.estado_em) footer.title = state + " em " + dateAndTime91(item.estado_em);
      if (item.citacao) {
        const quote = document.createElement("blockquote");
        quote.textContent = item.citacao;
        bubble.append(quote);
      }
      if (item.estado === "failed" && !item.apagada) {
        footer.classList.add("has-failure");
        const failure = failureDetail91(item.codigo_erro);
        if (failure) footer.textContent += " · "+failure;
      }
      if (item.editada_em && !item.apagada) footer.textContent += " · Editada no BUSSI";
      bubble.dataset.messageId = String(item.id);
      bubble.append(content);
      if (display?.footer) {
        const footerText = document.createElement("p");
        appendMessageText91(footerText,display.footer);
        bubble.append(footerText);
      }
      if (preview && (!display || display.reconstruido)) {
        const caption = document.createElement("span");
        caption.className = "bussi-desk-template-caption";
        caption.textContent = display ? "Modelo anterior reconstruído" : "Resumo do modelo enviado";
        bubble.append(caption);
      }
      if (preview?.buttons?.length) {
        const actions = document.createElement("ul");
        actions.className = "bussi-desk-template-actions";
        actions.setAttribute("aria-label","Botões exibidos ao cliente");
        for (const label of preview.buttons) {
          const action = document.createElement("li");
          action.textContent = label;
          actions.append(action);
        }
        bubble.append(actions);
      }
      addMessageImage91(bubble,item);
      if (item.direcao === "saida" && ["sent","delivered","read"].includes(item.estado)) {
        const ticks = document.createElement("span");
        ticks.className = "bussi-desk-receipt";
        ticks.dataset.state = item.estado;
        ticks.setAttribute("aria-hidden","true");
        ticks.textContent = item.estado === "sent" ? "✓" : "✓✓";
        footer.append(ticks);
      }
      bubble.append(footer);
      if (provider.value === "meta91" && !item.apagada) {
        const menu = document.createElement("details");
        menu.className = "bussi-desk-message-actions";
        const toggle = document.createElement("summary");
        toggle.textContent = "⌄";
        toggle.setAttribute("aria-label","Opções da mensagem");
        const controls = document.createElement("div");
        const addAction = (label, run) => {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = label;
          button.onclick = run;
          controls.append(button);
          return button;
        };
        addAction("Responder",() => {
          const phone = contact91();
          if (!phone || !canReply) {note.textContent = "A resposta precisa de uma janela de atendimento aberta.";return;}
          replyTarget91 = {phone,id:item.id};
          $("deskReplyText91").textContent = item.texto.slice(0,180);
          replyPanel91.hidden = false;
          menu.open = false;
          renewDraft91();
          input.focus();
        });
        addAction("Copiar texto",async () => {
          try {await navigator.clipboard.writeText(item.texto);note.textContent = "Texto copiado.";menu.open = false;}
          catch {note.textContent = "Não foi possível copiar automaticamente.";}
        });
        if (item.pode_reencaminhar) {
          let confirmed = false;
          const retry = addAction("Reencaminhar",async () => {
            const phone = contact91();
            if (!phone) return;
            if (!confirmed) {
              confirmed = true;
              retry.textContent = "Confirmar reenvio";
              note.textContent = item.codigo_erro === 131049
                ? "A Meta limitou este envio de marketing. Evite tentar novamente logo após a falha."
                : "A mensagem será reenviada para este contato.";
              return;
            }
            retry.disabled = true;
            try {
              const result = await api({action:"atendimento_reencaminhar",telefone:phone,id:item.id,confirmado:true});
              menu.open = false;
              if (contact91() === phone) {
                note.textContent = ({aceito:"Reenvio aceito pela Meta. Aguarde a entrega.",recusado:"A Meta recusou a nova tentativa.",
                  incerto:"Envio a confirmar. Consulte o histórico.",ja_registrado:"Já existe um reenvio para esta tentativa."})[result.status] || "";
                await loadHistory();
                void loadContacts();
              }
            } catch (error) {if (contact91() === phone) note.textContent = error.message;}
            finally {retry.disabled = false;}
          });
          menu.addEventListener("toggle",() => {
            if (!menu.open) {confirmed=false;retry.textContent="Reencaminhar";}
          });
        }
        if (item.editavel) addAction("Editar no BUSSI",() => {
          const phone = contact91();
          if (!phone) return;
          editTarget91 = {phone,id:item.id};
          editText91.value = item.texto;
          editPanel91.hidden = false;
          menu.open = false;
          editText91.focus();
        });
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "is-danger";
        remove.textContent = "Apagar mensagem";
        remove.onclick = () => {
          if (menuMessage91 !== item.id) {
            menuMessage91 = item.id;
            remove.textContent = "Confirmar exclusão no BUSSI";
            return;
          }
          const phone = contact91();
          if (!phone) return;
          remove.disabled = true;
          void api({action:"atendimento_apagar_mensagem",telefone:phone,id:item.id}).then(async () => {
            menuMessage91 = null;
            if (contact91() === phone) {
              chat = chat.map(row => row.id === item.id ? {...row,apagada:true,texto:""} : row);
              renderMessages(false);
              note.textContent = "Mensagem apagada no BUSSI.";
              await loadHistory();
            }
            void loadContacts();
          }).catch(error => {if (contact91() === phone) note.textContent = error.message;})
            .finally(() => {remove.disabled = false;});
        };
        menu.addEventListener("toggle",() => {
          if (menu.open) controls.scrollIntoView({block:"nearest",inline:"nearest"});
          if (!menu.open && menuMessage91 === item.id) {
            menuMessage91 = null;
            remove.textContent = "Apagar mensagem";
          }
        });
        controls.append(remove);
        menu.append(toggle,controls);
        bubble.append(menu);
      }
      messages.append(bubble);
    }
    if (scrollToEnd) history.scrollTop = history.scrollHeight;
  }

  const readMarkers91 = new Map();
  async function markVisibleMessages91(phone,rows) {
    if (provider.value !== "meta91" || contact91() !== phone || document.hidden || !pane.classList.contains("active") || !history.getClientRects().length) return;
    const newest = rows.reduce((max,row) => row.direcao === "entrada" ? Math.max(max,Number(row.id)) : max,0);
    const previous = readMarkers91.get(phone) || 0;
    if (!Number.isSafeInteger(newest) || newest <= previous) return;
    readMarkers91.set(phone,newest);
    try {
      await api({action:"atendimento_marcar_lida",telefone:phone,ate:newest});
      if (provider.value === "meta91") void loadContacts();
    } catch {
      if (readMarkers91.get(phone) === newest) readMarkers91.set(phone,previous);
    }
  }

  async function loadHistory(before) {
    if (!api || !selected) return;
    const seq = ++historySeq, phone = contactKey(selected);
    const previousHeight = history.scrollHeight, previousTop = history.scrollTop;
    const atBottom = previousHeight-previousTop-history.clientHeight < 55;
    try {
      const result = await api({action:route("atendimento_historico","novus_historico"),...address(phone),antes:before ?? null});
      if (seq !== historySeq || contactKey(selected) !== phone) return;
      if (provider.value === "meta91" && Object.hasOwn(result,"foto") && contactPhotos91.get(phone) !== result.foto) {
        contactPhotos91.set(phone,result.foto);
        renderContacts();
      }
      const hadMessages = chat.length > 0;
      const windowChanged = canReply !== result.pode_responder;
      canReply = result.pode_responder;
      if (windowChanged) note.textContent = "";
      const byId = new Map(chat.map(m => [m.id,m]));
      for (const item of result.mensagens) byId.set(item.id,item);
      const next = [...byId.values()];
      const changed = next.length !== chat.length || next.some((item,i) => item.estado !== chat[i]?.estado || item.estado_em !== chat[i]?.estado_em || item.codigo_erro !== chat[i]?.codigo_erro || item.pode_reencaminhar !== chat[i]?.pode_reencaminhar || item.imagem_disponivel !== chat[i]?.imagem_disponivel || item.apagada !== chat[i]?.apagada || item.editada_em !== chat[i]?.editada_em || item.citacao !== chat[i]?.citacao || item.texto !== chat[i]?.texto || JSON.stringify(item.modelo_exibicao) !== JSON.stringify(chat[i]?.modelo_exibicao));
      chat = next;
      if (before || !hadMessages) older.hidden = !result.mais || Boolean(before && !changed);
      if (changed || !hadMessages) renderMessages(!before && (atBottom || !hadMessages));
      if (before) history.scrollTop = previousTop + history.scrollHeight - previousHeight;
      setComposer();
      if (!before) void markVisibleMessages91(phone,result.mensagens);
    } catch (error) {
      if (seq === historySeq) note.textContent = error.message;
    }
  }

  function choose(contact) {
    if (!contactKey(contact)) return;
    if (contactKey(selected) === contactKey(contact)) {
      desk.classList.add("has-thread");
      void loadHistory();
      return;
    }
    openImages91.clear();
    selected = {...contact,nome:crmName91(contact)};
    showContactPhoto91($("deskContactAvatar91"),selected);
    menuMessage91 = null;
    clearEdit91();
    clearReply91();
    if (provider.value === "meta91") {
      returningPhone91 = selected.telefone;
      try {localStorage.setItem("bussi.desk91.lastPhone",returningPhone91);} catch {}
    }
    desk.classList.add("has-thread");
    chat = [];
    canReply = false;
    older.hidden = true;
    note.textContent = "";
    input.value = drafts.get(draftKey(contactKey(selected)))?.text ?? "";
    $("bussiDeskContact").textContent = selected.nome;
    $("bussiDeskPhone").textContent = [selected.telefone, selected.canal, selected.departamento].filter(Boolean).join(" · ");
    renderContacts();
    renderMessages(true);
    setComposer();
    void loadHistory();
  }

  search.addEventListener("input",() => {
    clearTimeout(debounce);
    ++listSeq;
    debounce = setTimeout(() => void loadContacts(),250);
  });
  threadBox.addEventListener("scroll",() => {
    if (hasMoreContacts && threadBox.scrollHeight - threadBox.scrollTop - threadBox.clientHeight < 120) {
      void loadContacts(true);
    }
  },{passive:true});
  older.onclick = () => {
    if (!chat.length) return;
    const cursor = isNovus()
      ? chat.reduce((first, item) => item.ocorrido_em < first ? item.ocorrido_em : first, chat[0].ocorrido_em)
      : Math.min(...chat.map(item => item.id));
    void loadHistory(cursor);
  };
  provider.addEventListener("change", () => {
    ++historySeq;
    directoryPanel91.hidden = provider.value !== "meta91";
    paintConnection91(lastDeskSync91 && Date.now()-lastDeskSync91 < 20000 ? "online" : "pending");
    $("deskProfile91").hidden = provider.value !== "meta91";
    directoryMode91 = false;
    try {
        directoryMode91 = provider.value === "meta91";
    } catch {}
    paintFilters91();
    directoryModeButton91.setAttribute("aria-pressed",String(folder91.value === "todos"));
    chatsModeButton91.setAttribute("aria-pressed",String(!directoryMode91));
    selected = null;
    clearEdit91();
    clearReply91();
    contacts = [];
    loadedContactQuery = "";
    offset = 0;
    chat = [];
    canReply = false;
    input.value = "";
    note.textContent = "";
    older.hidden = true;
    hasMoreContacts = false;
    $("bussiDeskContact").textContent = "Selecione uma conversa";
    $("deskContactAvatar91").textContent = "•";
    if (provider.value === "meta91") void syncBusiness91();
    $("bussiDeskPhone").textContent = "";
    desk.classList.remove("has-thread");
    renderContacts();
    renderMessages(false);
    setComposer();
    $("bussiDeskListStatus").textContent = "Carregando conversas…";
    void loadContacts();
  });
  $("bussiDeskRefresh").onclick = () => {void syncBusiness91(true); void loadContacts(); void loadHistory();};
  $("bussiDeskBack").onclick = () => {desk.classList.remove("has-thread"); search.focus();};
  nav.addEventListener("click",() => {void syncBusiness91(); void loadContacts(); void loadHistory();});
  pane.querySelectorAll("[data-desk-view]").forEach(button => {
    button.addEventListener("click",() => {
      const destination = [...document.querySelectorAll(".nav button[data-view]")]
        .find(item => item.dataset.view === button.dataset.deskView);
      destination?.click();
    });
  });
  input.addEventListener("input",() => {
    if (selected) drafts.set(draftKey(contactKey(selected)),{text:input.value,pedido:crypto.randomUUID()});
    setComposer();
  });
  input.addEventListener("keydown",event => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && !send.disabled) {
      event.preventDefault();
      $("bussiDeskComposer").requestSubmit();
    }
  });
  $("bussiDeskComposer").addEventListener("submit",async event => {
    event.preventDefault();
    if (isNovus() || !selected || !canReply || sending || !api) return;
    const phone = contactKey(selected);
    const key = draftKey(phone);
    const reply = replyTarget91?.phone === phone ? replyTarget91 : null;
    const draft = drafts.get(key) || {text:input.value,pedido:crypto.randomUUID()};
    if (!draft.text.trim()) return;
    drafts.set(key,draft);
    sending = true;
    note.textContent = "Enviando resposta…";
    setComposer();
    try {
      const {status} = await api({action:"atendimento_enviar",telefone:phone,texto:draft.text,pedido:draft.pedido,...(reply ? {respondendo_id:reply.id} : {})});
      if (["aceito","ja_registrado","incerto"].includes(status) && drafts.get(key) === draft) {
        drafts.delete(key);
        if (contactKey(selected) === phone) {
          input.value = "";
          if (replyTarget91 === reply) clearReply91();
        }
      }
      if (contactKey(selected) === phone) note.textContent = ({aceito:"Resposta aceita pela Meta.",ja_registrado:"Resposta já registrada.",
        recusado:"A resposta foi recusada. Confira o histórico.",incerto:"Resultado indeterminado. Confira o histórico."})[status] || "";
      void loadContacts();
      if (contactKey(selected) === phone) await loadHistory();
    } catch (error) {
      if (contactKey(selected) === phone) note.textContent = error.message;
    } finally {
      sending = false;
      setComposer();
    }
  });
  $("deskProfile91").hidden = provider.value !== "meta91";
  setComposer();
  window.BussiDesk = {setDirectory(value){directory91=value;renderContacts();restoreConversation91();renderClientInfo91();},setConnection(value){api=value}, start91(contact){if (provider.value !== "meta91") {provider.value="meta91"; provider.dispatchEvent(new Event("change"));} choose(contact); startSelected91.click();},open(contact){if (provider.value !== "meta91") {provider.value="meta91"; provider.dispatchEvent(new Event("change"));} nav.click(); choose(contact);}};
  function refreshDesk91() {
    if (!document.hidden && pane.classList.contains("active")) {
      void loadContacts();
      void loadHistory();
    } else if (soundEnabled91 && provider.value === "meta91") void refreshOrganization91();
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refreshDesk91();
  });
  window.setInterval(refreshDesk91,10000);
})();
