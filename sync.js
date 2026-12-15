"use strict";
/* ============================================================
   Sincronização com o Google Drive (sem servidor)
   - Login: Google Identity Services, escopo drive.file (só vê o ficheiro que o utilizador escolher).
   - O ficheiro dados_manutencao.xlsx é lido/gravado diretamente no Drive.
   - Conflitos: se o ficheiro mudou no Drive, baixa-se a versão nova e faz-se merge por ID/AtualizadoEm.
   Carregado ANTES de script.js: só usa as variáveis dele dentro de funções, nunca ao carregar.
   ============================================================ */

const ESCOPO_DRIVE = "https://www.googleapis.com/auth/drive.file";
const MIME_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const URL_FICHEIROS = "https://www.googleapis.com/drive/v3/files/";
const URL_UPLOAD = "https://www.googleapis.com/upload/drive/v3/files/";
const CHAVE_FILEID = "drive_file_id";
const CHAVE_PENDENTE = "sync_pendente";
const CHAVE_SESSAO = "drive_sessao";   // "1" depois de o utilizador já ter autorizado neste browser
const ATRASO_GRAVACAO_MS = 2000;
const ATRASO_RETENTATIVA_MS = 30000;

let tokenAcesso = null, tokenExpira = 0, tokenCliente = null, pedidoToken = null, resolverToken = null;
// Só em memória, de propósito: cada abertura da app baixa o ficheiro uma vez (traz também as folhas extra).
let versaoCarregada = null;
let emSync = false, repetir = false, mudancas = 0, timerSync = null, timerRetentativa = null;

const driveConfigurado = () => ["CLIENT_ID", "API_KEY", "APP_ID"].every(k => CONFIG_DRIVE[k] && !/^COLE_AQUI/.test(CONFIG_DRIVE[k]));
const idFicheiro = () => localStorage.getItem(CHAVE_FILEID);
const temPendente = () => localStorage.getItem(CHAVE_PENDENTE) === "1";
const tokenValido = () => !!tokenAcesso && Date.now() < tokenExpira;

class ErroHttp extends Error {
    constructor(status, texto) { super(texto); this.status = status; }
}

function aguardar(condicao, ms = 15000) {
    return new Promise((ok, falha) => {
        const inicio = Date.now();
        (function tentar() {
            if (condicao()) return ok();
            if (Date.now() - inicio > ms) return falha(new Error("A biblioteca do Google não carregou (sem internet?)."));
            setTimeout(tentar, 200);
        })();
    });
}

/* ---------- Estado na interface ---------- */
function mostrarEstado(texto, tipo = "") {
    $("syncEstado").textContent = texto;
    $("syncEstado").className = `sync-estado ${tipo}`;
}

function atualizarBotoesSync() {
    $("btnSync").textContent = !tokenValido() ? "Entrar com Google" : !idFicheiro() ? "Escolher ficheiro no Drive" : "Sincronizar agora";
    $("btnTrocar").hidden = !idFicheiro() || !!CONFIG_DRIVE.FILE_ID;
}

function tratarErroSync(e) {
    console.error("Sincronização:", e);
    const rede = !navigator.onLine || (e instanceof TypeError && /fetch|network|load failed/i.test(e.message));
    if (rede) {
        mostrarEstado("Sem ligação — alterações guardadas localmente", "aviso");
        agendarRetentativa();
    } else if (e.status === 401 || /interaction_required|login_required|access_denied|popup|user_logged_out|consent_required/i.test(e.message)) {
        tokenAcesso = null;
        mostrarEstado(temPendente() ? "Alterações guardadas localmente — entre com Google para sincronizar" : "Entre com Google para sincronizar", "aviso");
    } else if (e.status === 403 || e.status === 404) {
        mostrarEstado("Sem acesso ao ficheiro no Drive. Use “Trocar ficheiro” e escolha-o de novo.", "erro");
    } else {
        mostrarEstado(`Erro de sincronização: ${e.message}`, "erro");
    }
    atualizarBotoesSync();
}

/* ---------- Login (Google Identity Services) ---------- */
function obterToken(silencioso = false) {
    if (tokenValido()) return Promise.resolve(tokenAcesso);
    if (pedidoToken) return pedidoToken;
    pedidoToken = aguardar(() => window.google?.accounts?.oauth2).then(() => new Promise((ok, falha) => {
        resolverToken = { ok, falha };
        tokenCliente ||= google.accounts.oauth2.initTokenClient({
            client_id: CONFIG_DRIVE.CLIENT_ID,
            scope: ESCOPO_DRIVE,
            callback: r => {
                if (r.error) return resolverToken.falha(new Error(r.error));
                tokenAcesso = r.access_token;
                tokenExpira = Date.now() + (Number(r.expires_in) - 60) * 1000;
                localStorage.setItem(CHAVE_SESSAO, "1");
                carregarPerfil();
                resolverToken.ok(tokenAcesso);
            },
            error_callback: e => resolverToken.falha(new Error(e?.type || "popup_closed"))
        });
        tokenCliente.requestAccessToken({ prompt: silencioso ? "none" : "" });
    })).finally(() => { pedidoToken = null; atualizarBotoesSync(); });
    return pedidoToken;
}

/* ---------- Avatar da conta Google ---------- */
const CHAVE_PERFIL = "drive_perfil";

function mostrarAvatar(p) {
    const el = $("avatar");
    el.hidden = !p;
    if (!p) return;
    el.textContent = (p.nome || p.email || "?").trim().charAt(0).toUpperCase();   // inicial, caso a foto não carregue
    el.style.backgroundImage = p.foto ? `url("${p.foto}")` : "";
    el.title = `${p.nome || ""} ${p.email ? `(${p.email})` : ""}`.trim();
    el.setAttribute("aria-label", `Conta Google: ${el.title}`);
}

// A API do Drive devolve nome, email e foto da conta com o escopo drive.file (sem pedir mais permissões).
async function carregarPerfil() {
    try {
        const r = await fetch("https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress,photoLink)", { headers: { Authorization: `Bearer ${tokenAcesso}` } });
        if (!r.ok) return;
        const u = (await r.json()).user || {};
        const p = { nome: u.displayName, email: u.emailAddress, foto: u.photoLink };
        localStorage.setItem(CHAVE_PERFIL, JSON.stringify(p));
        mostrarAvatar(p);
    } catch { /* sem avatar: não é crítico */ }
}

/* ---------- Chamadas ao Drive ---------- */
async function chamarDrive(url, opcoes = {}, jaRenovou = false) {
    const t = await obterToken(true);
    const r = await fetch(url, { ...opcoes, headers: { ...opcoes.headers, Authorization: `Bearer ${t}` } });
    if (r.status === 401 && !jaRenovou) { tokenAcesso = null; return chamarDrive(url, opcoes, true); }
    if (!r.ok) throw new ErroHttp(r.status, `Drive respondeu ${r.status}`);
    return r;
}

const versaoDe = m => `${m.modifiedTime}|${m.headRevisionId || ""}`;

async function metaDrive(id) {
    const m = await (await chamarDrive(`${URL_FICHEIROS}${id}?fields=modifiedTime,headRevisionId,trashed`)).json();
    if (m.trashed) throw new ErroHttp(404, "O ficheiro está no lixo do Drive.");
    return { versao: versaoDe(m) };
}

async function baixarDrive(id) {
    return new Uint8Array(await (await chamarDrive(`${URL_FICHEIROS}${id}?alt=media`)).arrayBuffer());
}

// Atualiza só o conteúdo: nome e permissões do ficheiro ficam como estão.
async function enviarDrive(id, bytes) {
    const limite = `acwin${Date.now()}`;
    const corpo = new Blob([
        `--${limite}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{}\r\n--${limite}\r\nContent-Type: ${MIME_XLSX}\r\n\r\n`,
        bytes,
        `\r\n--${limite}--`
    ]);
    const r = await chamarDrive(`${URL_UPLOAD}${id}?uploadType=multipart&fields=modifiedTime,headRevisionId`, {
        method: "PATCH",
        headers: { "Content-Type": `multipart/related; boundary=${limite}` },
        body: corpo
    });
    return versaoDe(await r.json());
}

/* ---------- Merge ---------- */
const CAMPOS_MERGE = {
    manut: { id: x => x.ID, ts: x => x.AtualizadoEm, del: x => x.ApagadoEm },
    estoque: { id: x => x.id, ts: x => x.atualizadoEm, del: x => x.apagadoEm },
    equip: { id: x => x.id, ts: x => x.atualizadoEm, del: x => x.apagadoEm }
};

// Mesmo ID: fica o AtualizadoEm mais recente (empate: o do Drive). IDs que só existem de um lado são mantidos.
function mesclarLista(tipo, locais, remotos) {
    const c = CAMPOS_MERGE[tipo], t = x => Date.parse(c.ts(x)) || 0, mapa = new Map();
    remotos.forEach(x => mapa.set(c.id(x), x));
    locais.forEach(x => {
        const outro = mapa.get(c.id(x));
        if (!outro || t(x) > t(outro)) mapa.set(c.id(x), x);
    });
    const todos = [...mapa.values()];
    return [todos.filter(x => !c.del(x)), todos.filter(x => c.del(x))];
}

function mesclar(r) {
    const [d, ad] = mesclarLista("manut", [...dados, ...apagados.manut], [...r.dados, ...r.apagados.manut]);
    const [e, ae] = mesclarLista("estoque", [...estoque, ...apagados.estoque], [...r.estoque, ...r.apagados.estoque]);
    const [q, aq] = mesclarLista("equip", [...equipamentos, ...apagados.equip], [...r.equipamentos, ...r.apagados.equip]);
    return { dados: d, estoque: e, equipamentos: q, apagados: { manut: ad, estoque: ae, equip: aq }, outras: r.outras };
}

/* ---------- Sincronização ---------- */
async function sincronizar() {
    if (!driveConfigurado() || !idFicheiro()) return;
    if (emSync) { repetir = true; return; }
    emSync = true;
    clearTimeout(timerSync);
    clearTimeout(timerRetentativa);
    mostrarEstado("A sincronizar…", "ocupado");
    const mudancasNoInicio = mudancas;
    try {
        const id = idFicheiro();
        let versao = (await metaDrive(id)).versao;
        let pendente = temPendente();
        if (versao !== versaoCarregada) {
            const remoto = lerWorkbook(await baixarDrive(id));
            // Relido depois do download: uma edição feita enquanto baixava não pode ser descartada.
            pendente = temPendente() || remoto.semId > 0;   // IDs em falta são gravados já na 1.ª vez
            aplicarEstado(pendente ? mesclar(remoto) : remoto);
        }
        if (pendente) versao = await enviarDrive(id, bytesXlsx());   // bytesXlsx() lê o estado já aplicado, sem await no meio
        versaoCarregada = versao;
        if (mudancas === mudancasNoInicio) localStorage.removeItem(CHAVE_PENDENTE);
        else repetir = true;   // houve edição durante o envio: vai de novo
        const agora = new Date();
        mostrarEstado(`Sincronizado às ${dois(agora.getHours())}:${dois(agora.getMinutes())}`, "ok");
    } catch (e) {
        tratarErroSync(e);
    } finally {
        emSync = false;
        atualizarBotoesSync();
        if (repetir) { repetir = false; agendarSync(); }
    }
}

function agendarSync(ms = ATRASO_GRAVACAO_MS) {
    clearTimeout(timerSync);
    timerSync = setTimeout(sincronizar, ms);
}

function agendarRetentativa() {
    clearTimeout(timerRetentativa);
    timerRetentativa = setTimeout(sincronizar, ATRASO_RETENTATIVA_MS);
}

// Chamada por script.js depois de qualquer alteração gravada.
function notificarAlteracao() {
    mudancas++;
    localStorage.setItem(CHAVE_PENDENTE, "1");
    if (!driveConfigurado() || !idFicheiro()) return;
    mostrarEstado("Alterações pendentes de sincronização…", "aviso");
    agendarSync();
}

/* ---------- Escolher o ficheiro (Google Picker) ---------- */
async function escolherFicheiro() {
    const t = await obterToken();
    await aguardar(() => window.gapi);
    await new Promise(ok => gapi.load("picker", ok));
    const vista = () => new google.picker.DocsView(google.picker.ViewId.DOCS).setMimeTypes(MIME_XLSX).setIncludeFolders(true);
    const fixo = CONFIG_DRIVE.FILE_ID;
    new google.picker.PickerBuilder()
        .addView(fixo ? vista().setFileIds(fixo) : vista())            // ficheiro fixo: só ele aparece
        .addView(fixo ? vista().setFileIds(fixo).setOwnedByMe(false) : vista().setOwnedByMe(false))   // partilhados comigo
        .setOAuthToken(t)
        .setDeveloperKey(CONFIG_DRIVE.API_KEY)
        .setAppId(CONFIG_DRIVE.APP_ID)
        .setTitle("Escolha o dados_manutencao.xlsx")
        .setLocale("pt-BR")
        .setCallback(aoEscolherFicheiro)
        .build()
        .setVisible(true);
}

function aoEscolherFicheiro(r) {
    if (r.action !== google.picker.Action.PICKED) return;
    const doc = r.docs[0];
    if (!/\.xlsx$/i.test(doc.name)) return toast("Escolha um ficheiro .xlsx (o dados_manutencao.xlsx).", "erro");
    if (CONFIG_DRIVE.FILE_ID && doc.id !== CONFIG_DRIVE.FILE_ID) return toast("Esse não é o ficheiro partilhado da ACWIN.", "erro");
    localStorage.setItem(CHAVE_FILEID, doc.id);
    versaoCarregada = null;
    // Dados locais já existentes entram por merge, em vez de serem substituídos pelos do Drive.
    if (dados.length || estoque.length || equipamentos.length) localStorage.setItem(CHAVE_PENDENTE, "1");
    atualizarBotoesSync();
    sincronizar();
}

/* ---------- Arranque ---------- */
async function aoClicarSync() {
    try {
        await obterToken();
        if (!idFicheiro()) return await escolherFicheiro();
        await sincronizar();
    } catch (e) {
        tratarErroSync(e);
    }
}

function iniciarSync() {
    if (!driveConfigurado()) return;   // sem configuração a barra fica escondida e a app usa só dados locais
    // Ficheiro fixo na config: uma escolha antiga (outro ficheiro) deixa de valer.
    if (CONFIG_DRIVE.FILE_ID && idFicheiro() !== CONFIG_DRIVE.FILE_ID) localStorage.removeItem(CHAVE_FILEID);
    $("syncBar").hidden = false;
    $("btnSync").addEventListener("click", aoClicarSync);
    $("btnTrocar").addEventListener("click", () => escolherFicheiro().catch(tratarErroSync));
    window.addEventListener("online", () => sincronizar());
    window.addEventListener("offline", () => mostrarEstado("Sem ligação — alterações guardadas localmente", "aviso"));
    // Ao voltar à aba, vê se outra pessoa mudou o ficheiro.
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden && idFicheiro() && localStorage.getItem(CHAVE_SESSAO) === "1") sincronizar();
    });
    try { if (localStorage.getItem(CHAVE_SESSAO) === "1") mostrarAvatar(JSON.parse(localStorage.getItem(CHAVE_PERFIL))); } catch { /* perfil guardado inválido */ }
    atualizarBotoesSync();
    mostrarEstado(temPendente() ? "Alterações guardadas localmente — entre com Google para sincronizar" : "Google Drive não ligado");
    if (idFicheiro() && localStorage.getItem(CHAVE_SESSAO) === "1") sincronizar();   // tenta entrar sem popup
}
