"use strict";
/* ============================================================
   Manutenção ACWIN
   Os dados ficam no navegador (localStorage), sincronizam com o dados_manutencao.xlsx
   no Google Drive (sync.js) e também entram/saem por Excel (importar/exportar).
   As chaves e os nomes das colunas são os mesmos das versões anteriores,
   então o que já estava registrado continua funcionando.
   ============================================================ */

const $ = id => document.getElementById(id);

const CHAVE_ULTIMO_EXCEL = "ultimo_excel_base64";
const CHAVE_DADOS_LOCAL = "dashboard_manutencao_dados";
const CHAVE_ESTOQUE = "estoque_dados";
const CHAVE_EQUIPAMENTOS = "equipamentos";
const CHAVE_META = "meta_percentual";
const CHAVE_APAGADOS = "sync_apagados";

const SETORES_PADRAO = ["Corte", "Correr", "Cravação", "Vidro", "Expedição", "Logística", "Bites", "Manutenção", "Outros"];
const MESES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const DIAS_SEMANA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const AZUL = "#2563eb";
const CORES = ["#2563eb", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#06b6d4", "#84cc16", "#94a3b8", "#ec4899", "#64748b"];
const PAGINAS = ["dashboard", "manutencao", "estoque", "equipamentos"];

let dados = [];          // manutenções (linhas do Excel; colunas ID, AtualizadoEm, ApagadoEm incluídas)
let estoque = [];        // { nome, serie, equipamento, local, quantidade, id, atualizadoEm, extra }
let equipamentos = [];   // { nome, setor, ferramenta, id, atualizadoEm, extra }
// Registros excluídos: seguem no Excel com ApagadoEm para o merge não os ressuscitar; a interface não os vê.
let apagados = { manut: [], estoque: [], equip: [] };
let outrasAbas = {};     // folhas do Excel que a app não usa, devolvidas intactas na gravação
let charts = [];

let abaManut = "pendentes";
let selManut = null, selItem = null, selEquip = null;    // linha selecionada em cada tabela
let editManut = null, editItem = null, editEquip = null; // registro aberto no formulário (null = novo)
const ordem = {
    pendentes: { col: "criacao", dir: "asc" },     // mais antigas (mais atrasadas) primeiro
    historico: { col: "criacao", dir: "desc" },  // mais recentes primeiro
    estoque: { col: null, dir: "asc" },
    equipamentos: { col: null, dir: "asc" }
};
const busca = { manut: "", estoque: "", equip: "" };

/* ============================================================
   TEXTO E DATAS
   ============================================================ */
function normalizarTexto(txt) {
    return String(txt ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
}

function escaparHtml(v) {
    return String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function excelDateToJSDate(valor) {
    if (valor === null || valor === undefined || valor === "") return null;
    if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? null : new Date(valor.getTime());

    if (typeof valor === "number" && Number.isFinite(valor)) {
        // Número de série do Excel, mantendo a hora local do arquivo.
        const dias = Math.floor(valor);
        const minutos = Math.round((valor - dias) * 1440);
        const base = new Date(Date.UTC(1899, 11, 30) + dias * 86400000);
        const d = new Date(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), 0, minutos);
        return Number.isNaN(d.getTime()) ? null : d;
    }

    if (typeof valor === "string") {
        const texto = valor.trim();
        if (!texto) return null;
        const iso = texto.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
        if (iso) {
            const [, ys, ms, ds, hs = "0", mins = "0", secs = "0"] = iso;
            const d = new Date(+ys, +ms - 1, +ds, +hs, +mins, +secs);
            if (d.getFullYear() !== +ys || d.getMonth() !== +ms - 1 || d.getDate() !== +ds) return null;
            return d;
        }
        const pt = texto.match(/^(\d{1,2})[\/.](\d{1,2})[\/.](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
        if (pt) {
            const [, ds, ms, ys, hs = "0", mins = "0", secs = "0"] = pt;
            const dia = +ds, mes = +ms, ano = +ys, hora = +hs, minuto = +mins, segundo = +secs;
            if (mes < 1 || mes > 12 || dia < 1 || dia > 31 || hora > 23 || minuto > 59 || segundo > 59) return null;
            const d = new Date(ano, mes - 1, dia, hora, minuto, segundo);
            if (d.getFullYear() !== ano || d.getMonth() !== mes - 1 || d.getDate() !== dia) return null;
            return d;
        }
        const parsed = new Date(texto);
        return Number.isNaN(parsed.getTime()) ? null : parsed;
    }
    return null;
}

const dois = n => String(n).padStart(2, "0");

function formatarData(valor) {
    const d = excelDateToJSDate(valor);
    return d ? `${dois(d.getDate())}/${dois(d.getMonth() + 1)}/${d.getFullYear()}` : "";
}

function formatarDataInput(valor) {
    const d = excelDateToJSDate(valor);
    return d ? `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}` : "";
}

function timestamp(valor) {
    const d = excelDateToJSDate(valor);
    return d ? d.getTime() : 0;
}

function diferencaDias(dataInicial, dataFinal = new Date()) {
    const inicio = excelDateToJSDate(dataInicial);
    if (!inicio) return 0;
    const a = new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate());
    const b = new Date(dataFinal.getFullYear(), dataFinal.getMonth(), dataFinal.getDate());
    return Math.round((b - a) / 86400000);
}

function calcularMinutosEntre(inicio, conclusao) {
    const a = excelDateToJSDate(inicio), b = excelDateToJSDate(conclusao);
    if (!a || !b) return null;
    const dif = b - a;
    return dif < 0 ? null : Math.round(dif / 60000);
}

function formatarDuracao(minutos) {
    if (minutos === null || minutos === undefined || Number.isNaN(minutos)) return "0h";
    const h = Math.floor(minutos / 60), m = minutos % 60;
    if (h > 0 && m > 0) return `${h}h ${m}m`;
    if (h > 0) return `${h}h`;
    return `${m}m`;
}

/* ============================================================
   CAMPOS DAS MANUTENÇÕES
   As colunas do Excel podem ter nomes diferentes; estas funções acham a certa.
   ============================================================ */
function detectarColuna(row, nomes) {
    for (const key in row) {
        const k = normalizarTexto(key);
        for (const nome of nomes) if (k.includes(normalizarTexto(nome))) return row[key];
    }
    return null;
}

function getData(row) {
    if (row["Data de Inserção"]) return row["Data de Inserção"];
    if (row["Hora de Início"]) return row["Hora de Início"];
    return detectarColuna(row, ["data de insercao", "data", "hora de inicio"]) || row["Data de Criação"] || null;
}
const getDataCriacao = row => row["Data de Criação"] || detectarColuna(row, ["data de criacao", "data de insercao"]);
const getEquipamento = row => detectarColuna(row, ["equipamento", "maquina"]);
const getManutencao = row => row?.["Manutenção"] ?? row?.["Manutencao"] ?? detectarColuna(row, ["manutencao"]);
const getSetor = row => detectarColuna(row, ["setor", "area"]);
const getFrequencia = row => detectarColuna(row, ["frequencia"]);
const getFalha = row => row["Tipo de Falha"] || row["Falha"] || row.falha || "";
const getEstado = row => row["Estado"] || detectarColuna(row, ["estado"]) || "";

function getTipo(row) {
    if (!row) return "";
    const chaves = Object.keys(row);
    const exata = chaves.find(k => ["tipo de manutencao", "tipo"].includes(normalizarTexto(k)));
    if (exata !== undefined) return row[exata];
    const especifica = chaves.find(k => normalizarTexto(k).includes("tipo de manutencao"));
    return especifica !== undefined ? row[especifica] : "";
}

function getDataConclusao(row) {
    if (row["Data de Conclusão"]) return row["Data de Conclusão"];
    if (row["Hora de Conclusão"]) return row["Hora de Conclusão"];
    return detectarColuna(row, ["data de conclusao", "conclusao", "hora de conclusao"]) || null;
}

const getHoraInicio = row => detectarColuna(row, ["hora de inicio", "hora inicio", "inicio"]);
const getHoraConclusao = row => detectarColuna(row, ["hora de conclusao", "hora conclusao", "fim", "hora final"]);

const estaConcluida = row => normalizarTexto(getEstado(row)).includes("concl");
const inicioDe = row => getHoraInicio(row) || getData(row);
const conclusaoDe = row => getHoraConclusao(row) || getDataConclusao(row);
const COL_PARAGEM = "Tempo de Paragem (min)";
// Vale o tempo informado; registros antigos (início e conclusão) são calculados.
function duracaoMin(row) {
    const v = row[COL_PARAGEM];
    if (v === undefined || v === null || String(v).trim() === "") return calcularMinutosEntre(inicioDe(row), conclusaoDe(row));
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}
// "Fábrica", "Todos" e ferramentas não são máquinas: ficam fora do tempo de parada.
function duracaoParada(row) {
    const nome = normalizarTexto(getEquipamento(row));
    const fora = ["fabrica", "todos"].includes(nome) || nome.includes("ferramenta") || equipamentos.some(e => e.ferramenta && normalizarTexto(e.nome) === nome);
    return fora ? null : duracaoMin(row);
}
const diasEmAberto = row => diferencaDias(getDataCriacao(row) || getData(row));

/* Grava um valor no nome padrão da coluna e em todas as colunas equivalentes
   que vieram do Excel, para a edição aparecer qualquer que seja o nome original. */
function definirTodos(row, teste, chavePadrao, valor) {
    for (const k of Object.keys(row)) if (teste(normalizarTexto(k))) row[k] = valor;
    row[chavePadrao] = valor;
}

function aplicarCampos(row, c) {
    definirTodos(row, n => n.includes("data de criacao"), "Data de Criação", c.criacao);
    row[COL_PARAGEM] = c.paragem;
    definirTodos(row, n => n === "manutencao", "Manutenção", c.descricao);
    definirTodos(row, n => n.includes("equipamento") || n.includes("maquina"), "Equipamento", c.equipamento);
    definirTodos(row, n => n.includes("setor") || n === "area", "Setor", c.setor);
    definirTodos(row, n => n === "tipo" || n.includes("tipo de manutencao"), "Tipo de Manutenção", c.tipo);
    definirTodos(row, n => n === "falha" || n.includes("tipo de falha"), "Tipo de Falha", c.falha);
    definirTodos(row, n => n.includes("frequencia"), "Frequencia", c.frequencia);
    definirTodos(row, n => n.includes("estado"), "Estado", c.estado);
}

/* Registros antigos sem data de criação recebem a de início (sem inventar horários). */
function normalizarHorariosExistentes() {
    dados.forEach(row => {
        if (!row || typeof row !== "object") return;
        if (!getDataCriacao(row)) {
            const d = excelDateToJSDate(getHoraInicio(row) || getData(row));
            if (d) row["Data de Criação"] = d;
        }
        const conclusao = excelDateToJSDate(getDataConclusao(row));
        if (conclusao && !getHoraConclusao(row)) row["Hora de Conclusão"] = conclusao;
        // Histórico: grava o tempo que já era calculado, na coluna nova.
        const min = duracaoMin(row);
        if (min !== null) row[COL_PARAGEM] = min;
    });
}

/* ============================================================
   ARMAZENAMENTO
   ============================================================ */
function salvarLocal(chave, valor) {
    try {
        localStorage.setItem(chave, JSON.stringify(valor));
        return true;
    } catch (erro) {
        console.error("Erro ao salvar", chave, erro);
        toast("Não foi possível salvar: o armazenamento do navegador está cheio ou bloqueado.", "erro");
        return false;
    }
}

function lerLista(chave) {
    try {
        const v = JSON.parse(localStorage.getItem(chave));
        return Array.isArray(v) ? v : null;
    } catch {
        return null;
    }
}

// Grava no navegador e avisa o sync (que grava no Drive depois de ~2 s sem novas alterações).
function persistir(chave, valor) {
    const ok = salvarLocal(chave, valor);
    salvarLocal(CHAVE_APAGADOS, apagados);
    notificarAlteracao();
    return ok;
}
const salvarDados = () => persistir(CHAVE_DADOS_LOCAL, dados);
const salvarEstoque = () => persistir(CHAVE_ESTOQUE, estoque);
const salvarEquipamentos = () => persistir(CHAVE_EQUIPAMENTOS, equipamentos);

/* ---------- IDs e carimbos de edição (base do merge) ---------- */
const agoraISO = () => new Date().toISOString();
const novoId = () => crypto.randomUUID?.() || "id-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

// Registro antigo, sem ID: o ID sai do conteúdo, igual em qualquer dispositivo (senão cada um geraria o seu e duplicaria).
function geradorIdLegado() {
    const contagem = new Map();
    return chave => {
        let h = 5381;
        for (const c of chave) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
        const n = (contagem.get(h) || 0) + 1;
        contagem.set(h, n);
        return `legado-${h.toString(36)}-${n}`;
    };
}
const chaveManut = r => [timestamp(getDataCriacao(r) || getData(r)), getManutencao(r), getEquipamento(r)].join("|");
const chaveItem = i => [i.nome, i.serie, i.equipamento, i.local].join("|");

// Dados locais de versões anteriores não têm ID. Devolve true se algum foi preenchido.
function garantirIds() {
    let mudou = false;
    const grupos = [[dados, "ID", chaveManut], [estoque, "id", chaveItem], [equipamentos, "id", e => e.nome]];
    for (const [lista, campo, chave] of grupos) {
        const gerar = geradorIdLegado();
        lista.forEach(x => { if (!x[campo]) { x[campo] = gerar(String(chave(x))); mudou = true; } });
    }
    return mudou;
}

/* ============================================================
   AVISOS
   ============================================================ */
let toastTimer = null;
function toast(texto, tipo = "ok") {
    const el = $("toast");
    el.textContent = texto;
    el.className = `toast ${tipo}`;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, tipo === "erro" ? 6000 : 3500);
}

/* ============================================================
   NAVEGAÇÃO
   ============================================================ */
function paginaDoHash() {
    const h = location.hash.slice(1);
    return PAGINAS.includes(h) ? h : "dashboard";
}

function mostrarPagina(pagina) {
    document.querySelectorAll(".page").forEach(s => { s.hidden = s.id !== "pg-" + pagina; });
    window.scrollTo(0, 0);
    // Os controles de sincronização ficam ao lado dos botões do cabeçalho de cada página.
    document.querySelector(`#pg-${pagina} .header-actions`)?.prepend($("syncBar"));
    document.querySelectorAll(".sidebar a[data-page]").forEach(a => {
        if (a.dataset.page === pagina) a.setAttribute("aria-current", "page");
        else a.removeAttribute("aria-current");
    });
    fecharTodosModais();
}

/* ============================================================
   MODAIS
   ============================================================ */
function abrirModal(id) {
    $(id).hidden = false;
    document.body.classList.add("modal-aberto");
}

function fecharModal(id) {
    $(id).hidden = true;
    if (!document.querySelector(".modal:not([hidden])")) document.body.classList.remove("modal-aberto");
}

function fecharTodosModais() {
    document.querySelectorAll(".modal").forEach(m => { m.hidden = true; });
    document.body.classList.remove("modal-aberto");
}

function mostrarErroForm(id, texto) {
    const el = $(id);
    el.textContent = texto || "";
    el.hidden = !texto;
}

/* Seleciona um valor num <select>; se ele não existir na lista (ex.: veio do Excel), é acrescentado. */
function definirSelect(select, valor) {
    const v = valor === null || valor === undefined ? "" : String(valor);
    if (v && ![...select.options].some(o => o.value === v)) {
        const opt = new Option(v, v);
        select.appendChild(opt);
    }
    select.value = v;
}

function preencherSelect(select, opcoes, textoVazio = "— Selecionar —") {
    const atual = select.value;
    select.replaceChildren(new Option(textoVazio, ""));
    opcoes.forEach(({ valor, texto }) => select.appendChild(new Option(texto ?? valor, valor)));
    if ([...select.options].some(o => o.value === atual)) select.value = atual;
}

function listaSetores() {
    const todos = new Set(SETORES_PADRAO);
    equipamentos.forEach(e => e.setor && todos.add(String(e.setor).trim()));
    dados.forEach(r => { const s = String(getSetor(r) || "").trim(); if (s) todos.add(s); });
    return [...todos].sort((a, b) => a.localeCompare(b, "pt-BR"));
}

function atualizarListasAuxiliares() {
    $("listaSetores").replaceChildren(...listaSetores().map(s => new Option(s)));
    const nomes = [...new Set(equipamentos.map(e => e.nome))].sort((a, b) => a.localeCompare(b, "pt-BR"));
    $("listaEquipamentos").replaceChildren(...nomes.map(n => new Option(n)));
}

/* ============================================================
   TABELA GENÉRICA (ordenação, seleção, busca)
   ============================================================ */
function compararValores(a, b, direcao) {
    const r = (typeof a === "number" && typeof b === "number")
        ? a - b
        : String(a ?? "").localeCompare(String(b ?? ""), "pt-BR", { numeric: true, sensitivity: "base" });
    return direcao === "asc" ? r : -r;
}

function alternarOrdem(estado, col) {
    if (estado.col === col) estado.dir = estado.dir === "asc" ? "desc" : "asc";
    else { estado.col = col; estado.dir = "asc"; }
}

function filtrarBusca(linhas, colunas, termo) {
    const palavras = normalizarTexto(termo).split(/\s+/).filter(Boolean);
    if (!palavras.length) return linhas;
    return linhas.filter(o => {
        const texto = normalizarTexto(colunas.map(c => c.texto ? c.texto(o) : c.val(o)).join(" "));
        return palavras.every(p => texto.includes(p));
    });
}

function renderTabela(cfg) {
    const tabela = $(cfg.tabela);
    const thead = tabela.tHead, tbody = tabela.tBodies[0];

    const trh = document.createElement("tr");
    cfg.colunas.forEach(c => {
        const th = document.createElement("th");
        th.scope = "col";
        if (c.cls) th.className = c.cls;
        const b = document.createElement("button");
        b.type = "button";
        b.className = "th-sort";
        b.textContent = c.label;
        if (cfg.ordem.col === c.key) {
            b.dataset.dir = cfg.ordem.dir;
            th.setAttribute("aria-sort", cfg.ordem.dir === "asc" ? "ascending" : "descending");
        }
        b.addEventListener("click", () => cfg.aoOrdenar(c.key));
        th.appendChild(b);
        trh.appendChild(th);
    });
    thead.replaceChildren(trh);

    const linhas = [...cfg.linhas];
    const colOrdem = cfg.colunas.find(c => c.key === cfg.ordem.col);
    if (colOrdem) {
        const chave = colOrdem.sort || (o => normalizarTexto(colOrdem.val(o)));
        linhas.sort((a, b) => compararValores(chave(a), chave(b), cfg.ordem.dir));
    }

    const frag = document.createDocumentFragment();
    linhas.forEach(o => {
        const tr = document.createElement("tr");
        tr.tabIndex = 0;
        if (o === cfg.selecionado) tr.classList.add("selecionada");
        const classe = cfg.classeLinha?.(o);
        if (classe) tr.classList.add(classe);
        cfg.colunas.forEach(c => {
            const td = document.createElement("td");
            if (c.cls) td.className = c.cls;
            const v = c.val(o);
            if (c.html) td.innerHTML = v; else td.textContent = v ?? "";
            tr.appendChild(td);
        });
        const selecionar = () => {
            tbody.querySelectorAll("tr.selecionada").forEach(r => r.classList.remove("selecionada"));
            tr.classList.add("selecionada");
            cfg.aoSelecionar(o);
        };
        tr.addEventListener("click", selecionar);
        tr.addEventListener("dblclick", () => { selecionar(); cfg.aoAbrir(o); });
        tr.addEventListener("keydown", e => {
            if (e.key === "Enter") { selecionar(); cfg.aoAbrir(o); }
            else if (e.key === " ") { e.preventDefault(); selecionar(); }
        });
        frag.appendChild(tr);
    });
    tbody.replaceChildren(frag);

    const vazio = tabela.parentElement.querySelector(".table-empty");
    vazio.textContent = cfg.vazio;
    vazio.hidden = linhas.length > 0;
}

/* ============================================================
   MANUTENÇÕES
   ============================================================ */
function classeAtraso(dias) {
    if (dias > 15) return "vermelho";
    if (dias > 7) return "laranja";
    if (dias >= 2) return "amarelo";
    return "";
}

function textoDias(d) {
    if (d < 0) return "agendada";
    if (d === 0) return "hoje";
    return d === 1 ? "1 dia" : `${d} dias`;
}

const COLS_MANUT = {
    criacao: { label: "Criação", val: r => formatarData(getDataCriacao(r)), sort: r => timestamp(getDataCriacao(r)), cls: "num" },
    duracao: { label: "Duração", val: r => { const m = duracaoMin(r); return m === null ? "" : formatarDuracao(m); }, sort: r => duracaoMin(r) ?? -1, cls: "num" },
    descricao: { label: "Descrição", val: r => getManutencao(r) || "", cls: "col-desc" },
    equipamento: { label: "Equipamento", val: r => getEquipamento(r) || "" },
    setor: { label: "Setor", val: r => getSetor(r) || "" },
    tipo: { label: "Tipo", val: r => getTipo(r) || "" },
    falha: { label: "Falha", val: r => getFalha(r) || "" },
    atraso: {
        label: "Em aberto",
        html: true,
        val: r => {
            const d = diasEmAberto(r), c = classeAtraso(d);
            return `<span class="badge${c ? " badge-" + c : ""}">${textoDias(d)}</span>`;
        },
        texto: r => textoDias(diasEmAberto(r)),
        sort: r => diasEmAberto(r)
    }
};

const COLUNAS_ABA = {
    pendentes: ["criacao", "descricao", "equipamento", "setor", "tipo", "falha", "atraso"],
    historico: ["criacao", "duracao", "descricao", "equipamento", "setor", "tipo", "falha"]
};

function renderManut() {
    const pendentes = dados.filter(r => !estaConcluida(r));
    const historico = dados.filter(estaConcluida);
    $("countPend").textContent = pendentes.length;
    $("countHist").textContent = historico.length;

    const colunas = COLUNAS_ABA[abaManut].map(key => ({ key, ...COLS_MANUT[key] }));
    const lista = filtrarBusca(abaManut === "pendentes" ? pendentes : historico, colunas, busca.manut);
    if (selManut && !lista.includes(selManut)) selManut = null;

    document.querySelectorAll(".tab").forEach(t => t.setAttribute("aria-selected", String(t.dataset.tab === abaManut)));
    $("legendaAtraso").hidden = abaManut !== "pendentes";

    renderTabela({
        tabela: "tabelaManut",
        colunas,
        linhas: lista,
        ordem: ordem[abaManut],
        selecionado: selManut,
        classeLinha: abaManut === "pendentes" ? r => { const c = classeAtraso(diasEmAberto(r)); return c ? "atraso-" + c : ""; } : null,
        aoSelecionar: r => { selManut = r; atualizarBotoesManut(); },
        aoAbrir: r => abrirModalManut(r),
        aoOrdenar: col => { alternarOrdem(ordem[abaManut], col); renderManut(); },
        vazio: busca.manut ? "Nenhuma manutenção encontrada para essa busca."
            : abaManut === "pendentes" ? "Nenhuma manutenção pendente. 🎉" : "Nenhuma manutenção concluída ainda."
    });
    atualizarBotoesManut();
}

function atualizarBotoesManut() {
    $("btnEditarManut").disabled = !selManut;
    $("btnExcluirManut").disabled = !selManut;
}

function trocarAba(aba) {
    abaManut = aba;
    selManut = null;
    renderManut();
}

function opcoesEquipamentos() {
    return [...equipamentos]
        .sort((a, b) => String(a.nome).localeCompare(String(b.nome), "pt-BR"))
        .map(e => ({ valor: e.nome, texto: e.setor ? `${e.nome} — ${e.setor}` : e.nome }));
}

// Preventivas e melhorias (inclui rondas) não são falhas.
const contaComoFalha = tipo => !/preventiva|melhoria/.test(normalizarTexto(tipo));

function atualizarCampoFalha() {
    $("campoFalha").hidden = !contaComoFalha($("novoTipo").value);
}

function atualizarCampoFrequencia() {
    const preventiva = normalizarTexto($("novoTipo").value).includes("preventiva");
    $("campoFrequencia").hidden = !preventiva && !$("novoFrequencia").value;
}

function abrirModalManut(row = null) {
    editManut = row;
    $("tituloModalManut").textContent = row ? "Editar manutenção" : "Nova manutenção";
    mostrarErroForm("erroManut", "");

    preencherSelect($("novoEquipamento"), opcoesEquipamentos());
    preencherSelect($("novoSetor"), listaSetores().map(s => ({ valor: s })));

    if (row) {
        $("novoManutencao").value = getManutencao(row) || "";
        definirSelect($("novoEquipamento"), getEquipamento(row));
        definirSelect($("novoSetor"), getSetor(row));
        definirSelect($("novoTipo"), getTipo(row));
        definirSelect($("novoFalha"), getFalha(row));
        definirSelect($("novoFrequencia"), getFrequencia(row));
        definirSelect($("novoEstado"), estaConcluida(row) ? "Concluído" : "Pendente");
        $("novoDataCriacao").value = formatarDataInput(getDataCriacao(row));
        const min = duracaoMin(row);
        $("novoParagemHoras").value = min === null ? "" : Math.floor(min / 60);
        $("novoParagemMin").value = min === null ? "" : min % 60;
    } else {
        $("formManut").reset();
        $("novoEquipamento").value = "";
        $("novoSetor").value = "";
        $("novoEstado").value = "Pendente";
        $("novoDataCriacao").value = formatarDataInput(new Date());
    }
    atualizarCampoFrequencia();
    atualizarCampoFalha();
    abrirModal("modalManut");
    $("novoManutencao").focus();
}

function salvarManut(e) {
    e.preventDefault();
    const v = id => $(id).value;
    const estado = v("novoEstado") || "Pendente";
    // Data não alterada: mantém o valor gravado (e o horário, nos registros antigos).
    const mesmaData = editManut && v("novoDataCriacao") === formatarDataInput(getDataCriacao(editManut));
    const criacao = mesmaData ? excelDateToJSDate(getDataCriacao(editManut))
        : v("novoDataCriacao") ? excelDateToJSDate(v("novoDataCriacao")) : new Date();
    const horas = Number(v("novoParagemHoras")), minutos = Number(v("novoParagemMin"));
    const semTempo = v("novoParagemHoras") === "" && v("novoParagemMin") === "";
    // badInput: o navegador devolve "" quando o que foi digitado não é número.
    const invalido = ["novoParagemHoras", "novoParagemMin"].some(id => $(id).validity.badInput)
        || ![horas, minutos].every(n => Number.isInteger(n) && n >= 0);

    let erro = "";
    if (!v("novoEquipamento")) erro = "Escolha o equipamento.";
    else if (!criacao) erro = "A data de criação é inválida.";
    else if (invalido) erro = "O tempo de paragem deve usar números inteiros, sem negativos.";
    else if (estado === "Concluído" && semTempo) erro = "Para marcar como Concluído, preencha o tempo de paragem.";
    if (erro) return mostrarErroForm("erroManut", erro);

    const campos = {
        criacao,
        paragem: semTempo ? "" : horas * 60 + minutos,
        descricao: v("novoManutencao").trim(),
        equipamento: v("novoEquipamento"),
        setor: v("novoSetor"),
        tipo: v("novoTipo"),
        falha: contaComoFalha(v("novoTipo")) ? v("novoFalha") : "",
        frequencia: v("novoFrequencia"),
        estado
    };

    // Um sync pode ter trocado o objeto enquanto o formulário estava aberto: acha-se pelo ID.
    const alvo = editManut && (dados.includes(editManut) ? editManut : dados.find(r => r.ID && r.ID === editManut.ID));
    if (alvo) {
        // Data corrigida: o início/conclusão antigos deixariam o registro no dia errado.
        if (!mesmaData) definirTodos(alvo, n => n.includes("inicio") || n.includes("conclusao"), "Hora de Início", "");
        aplicarCampos(alvo, campos);
        alvo.AtualizadoEm = agoraISO();
        toast("Manutenção atualizada.");
    } else {
        dados.push({
            "ID": novoId(),
            "AtualizadoEm": agoraISO(),
            "Data de Criação": campos.criacao,
            [COL_PARAGEM]: campos.paragem,
            "Manutenção": campos.descricao,
            "Equipamento": campos.equipamento,
            "Setor": campos.setor,
            "Tipo de Manutenção": campos.tipo,
            "Frequencia": campos.frequencia,
            "Tipo de Falha": campos.falha,
            "Estado": campos.estado
        });
        toast("Manutenção criada.");
    }
    editManut = null;
    selManut = null;
    salvarDados();
    fecharModal("modalManut");
    atualizarTudo();
}

function excluirManut() {
    if (!selManut) return;
    const desc = getManutencao(selManut) || getEquipamento(selManut) || "esta manutenção";
    if (!confirm(`Excluir "${desc}"?\nEssa ação não pode ser desfeita.`)) return;
    const i = dados.indexOf(selManut);
    if (i !== -1) {
        dados.splice(i, 1);
        selManut.ApagadoEm = selManut.AtualizadoEm = agoraISO();
        apagados.manut.push(selManut);
    }
    selManut = null;
    salvarDados();
    atualizarTudo();
    toast("Manutenção excluída.");
}

/* ============================================================
   ESTOQUE
   ============================================================ */
const COLS_ESTOQUE = [
    { key: "nome", label: "Item", val: i => i.nome, cls: "col-desc" },
    { key: "serie", label: "Número de série", val: i => i.serie },
    { key: "equipamento", label: "Equipamento", val: i => i.equipamento },
    { key: "local", label: "Local", val: i => i.local },
    {
        key: "quantidade", label: "Quantidade", cls: "num", html: true,
        val: i => Number(i.quantidade) > 0 ? escaparHtml(i.quantidade) : '<span class="badge badge-erro">0 · sem estoque</span>',
        texto: i => Number(i.quantidade) > 0 ? String(i.quantidade) : "0 sem estoque",
        sort: i => Number(i.quantidade) || 0
    }
];

function renderEstoque() {
    const lista = filtrarBusca(estoque, COLS_ESTOQUE, busca.estoque);
    if (selItem && !lista.includes(selItem)) selItem = null;
    renderTabela({
        tabela: "tabelaEstoque",
        colunas: COLS_ESTOQUE,
        linhas: lista,
        ordem: ordem.estoque,
        selecionado: selItem,
        aoSelecionar: i => { selItem = i; atualizarBotoesEstoque(); },
        aoAbrir: i => abrirModalItem(i),
        aoOrdenar: col => { alternarOrdem(ordem.estoque, col); renderEstoque(); },
        vazio: busca.estoque ? "Nenhum item encontrado." : "Nenhuma peça cadastrada. Use “+ Novo item”."
    });
    atualizarBotoesEstoque();
}

function atualizarBotoesEstoque() {
    $("btnEditarItem").disabled = !selItem;
    $("btnExcluirItem").disabled = !selItem;
}

// Posição do registro na lista; se um sync trocou o objeto com o formulário aberto, acha-se pelo ID.
function acharIndice(lista, ref) {
    if (!ref) return -1;
    const i = lista.indexOf(ref);
    return i !== -1 || !ref.id ? i : lista.findIndex(x => x.id === ref.id);
}

function abrirModalItem(item = null) {
    editItem = item;
    $("tituloModalItem").textContent = item ? "Editar item" : "Novo item";
    mostrarErroForm("erroItem", "");
    $("itemNome").value = item?.nome || "";
    $("itemSerie").value = item?.serie || "";
    $("itemEquip").value = item?.equipamento || "";
    $("itemLocal").value = item?.local || "";
    $("itemQtd").value = item ? (item.quantidade ?? 0) : "";
    abrirModal("modalItem");
    $("itemNome").focus();
}

function salvarItem(e) {
    e.preventDefault();
    const nome = $("itemNome").value.trim();
    const qtdTexto = $("itemQtd").value;
    const quantidade = Number(qtdTexto);
    if (!nome) return mostrarErroForm("erroItem", "Informe o nome do item.");
    if (qtdTexto === "" || !Number.isFinite(quantidade) || quantidade < 0) return mostrarErroForm("erroItem", "Informe uma quantidade válida (zero ou mais).");

    const i = acharIndice(estoque, editItem);
    const novo = {
        nome,
        serie: $("itemSerie").value.trim(),
        equipamento: $("itemEquip").value.trim(),
        local: $("itemLocal").value.trim(),
        quantidade,
        id: editItem?.id || novoId(),
        atualizadoEm: agoraISO(),
        extra: editItem?.extra || {}
    };
    if (i !== -1) { estoque[i] = novo; toast("Item atualizado."); }
    else { estoque.push(novo); toast("Item adicionado."); }
    editItem = null;
    selItem = null;
    salvarEstoque();
    fecharModal("modalItem");
    renderEstoque();
}

function excluirItem() {
    if (!selItem) return;
    if (!confirm(`Excluir o item "${selItem.nome}" do estoque?`)) return;
    const i = estoque.indexOf(selItem);
    if (i !== -1) apagados.estoque.push({ ...estoque.splice(i, 1)[0], apagadoEm: agoraISO(), atualizadoEm: agoraISO() });
    selItem = null;
    salvarEstoque();
    renderEstoque();
    toast("Item excluído.");
}

/* ============================================================
   EQUIPAMENTOS
   ============================================================ */
function contarManutencoes(nome) {
    const n = normalizarTexto(nome);
    return dados.filter(r => normalizarTexto(getEquipamento(r)) === n).length;
}

const COLS_EQUIP = [
    { key: "nome", label: "Equipamento", val: e => e.nome },
    { key: "setor", label: "Setor", val: e => e.setor },
    { key: "ferramenta", label: "Ferramenta", val: e => e.ferramenta ? "Sim" : "" },
    { key: "manut", label: "Manutenções", cls: "num", val: e => String(contarManutencoes(e.nome)), sort: e => contarManutencoes(e.nome) }
];

function renderEquip() {
    const lista = filtrarBusca(equipamentos, COLS_EQUIP.slice(0, 2), busca.equip);
    if (selEquip && !lista.includes(selEquip)) selEquip = null;
    renderTabela({
        tabela: "tabelaEquipamentos",
        colunas: COLS_EQUIP,
        linhas: lista,
        ordem: ordem.equipamentos,
        selecionado: selEquip,
        aoSelecionar: e => { selEquip = e; atualizarBotoesEquip(); },
        aoAbrir: e => abrirModalEquip(e),
        aoOrdenar: col => { alternarOrdem(ordem.equipamentos, col); renderEquip(); },
        vazio: busca.equip ? "Nenhum equipamento encontrado." : "Nenhum equipamento cadastrado. Use “+ Novo equipamento”."
    });
    atualizarBotoesEquip();
}

function atualizarBotoesEquip() {
    $("btnEditarEquip").disabled = !selEquip;
    $("btnExcluirEquip").disabled = !selEquip;
}

function abrirModalEquip(eq = null) {
    editEquip = eq;
    $("tituloModalEquip").textContent = eq ? "Editar equipamento" : "Novo equipamento";
    mostrarErroForm("erroEquip", "");
    $("equipNome").value = eq?.nome || "";
    $("equipSetor").value = eq?.setor || "";
    $("equipFerramenta").checked = !!eq?.ferramenta;
    abrirModal("modalEquip");
    $("equipNome").focus();
}

function salvarEquip(e) {
    e.preventDefault();
    const nome = $("equipNome").value.trim();
    const setor = $("equipSetor").value.trim();
    if (!nome || !setor) return mostrarErroForm("erroEquip", "Preencha o nome e o setor.");
    const repetido = equipamentos.some(x => x !== editEquip && normalizarTexto(x.nome) === normalizarTexto(nome));
    if (repetido) return mostrarErroForm("erroEquip", "Já existe um equipamento com esse nome.");

    const i = acharIndice(equipamentos, editEquip);
    const novo = { nome, setor, ferramenta: $("equipFerramenta").checked, id: editEquip?.id || novoId(), atualizadoEm: agoraISO(), extra: editEquip?.extra || {} };
    if (i !== -1) { equipamentos[i] = novo; toast("Equipamento atualizado."); }
    else { equipamentos.push(novo); toast("Equipamento adicionado."); }
    editEquip = null;
    selEquip = null;
    salvarEquipamentos();
    fecharModal("modalEquip");
    atualizarTudo();
}

function excluirEquip() {
    if (!selEquip) return;
    if (!confirm(`Excluir o equipamento "${selEquip.nome}"?\nAs manutenções já registradas não são apagadas.`)) return;
    const i = equipamentos.indexOf(selEquip);
    if (i !== -1) apagados.equip.push({ ...equipamentos.splice(i, 1)[0], apagadoEm: agoraISO(), atualizadoEm: agoraISO() });
    selEquip = null;
    salvarEquipamentos();
    atualizarListasAuxiliares();
    renderEquip();
    toast("Equipamento excluído.");
}

/* ============================================================
   DASHBOARD
   ============================================================ */
if (window.Chart) {
    Chart.defaults.animation = false;
    Chart.defaults.color = "#64748b";
    Chart.defaults.font.family = '"Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif';
    Chart.defaults.plugins.title.align = "start";
    Chart.defaults.plugins.title.color = "#1e293b";
    Chart.defaults.plugins.title.font = { size: 14, weight: "600" };
    Chart.defaults.plugins.title.padding = { top: 0, bottom: 14 };
    // Mensagem no lugar de um gráfico vazio.
    Chart.register({
        id: "semDados",
        afterDraw(chart) {
            if (chart.data.datasets.some(ds => ds.data.some(v => v > 0))) return;
            const { ctx, chartArea: a } = chart;
            if (!a) return;
            ctx.save();
            ctx.fillStyle = "#94a3b8";
            ctx.font = "14px " + Chart.defaults.font.family;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText("Sem dados no período", (a.left + a.right) / 2, (a.top + a.bottom) / 2);
            ctx.restore();
        }
    });
}

function datasDosDados(lista = dados) {
    return lista.map(r => excelDateToJSDate(getData(r)));
}

function preencherOpcoesFiltro(id, valores, rotulo, preferido) {
    const select = $(id);
    const atual = select.value;
    select.replaceChildren(...valores.map(v => new Option(rotulo(v), v)));
    if (!valores.length) return;
    if (atual !== "" && valores.includes(Number(atual))) select.value = atual;
    else select.value = preferido(valores);
}

function preencherFiltroAno() {
    const anos = [...new Set(datasDosDados().filter(Boolean).map(d => d.getFullYear()))].sort((a, b) => a - b);
    preencherOpcoesFiltro("anoFiltro", anos, String, v => Math.max(...v));
}

function preencherFiltroMes() {
    const ano = $("anoFiltro").value;
    const meses = [...new Set(datasDosDados().filter(d => d && (!ano || d.getFullYear() == ano)).map(d => d.getMonth()))].sort((a, b) => a - b);
    const hoje = new Date();
    preencherOpcoesFiltro("mesFiltro", meses, m => MESES[m], v => (ano == hoje.getFullYear() && v.includes(hoje.getMonth())) ? hoje.getMonth() : v[v.length - 1]);
}

function preencherFiltroDia() {
    const ano = $("anoFiltro").value, mes = $("mesFiltro").value;
    const dias = [...new Set(datasDosDados().filter(d => d && (!ano || d.getFullYear() == ano) && (mes === "" || d.getMonth() == mes)).map(d => d.getDate()))].sort((a, b) => a - b);
    preencherOpcoesFiltro("diaFiltro", dias, d => dois(d), v => v[v.length - 1]);
}

function atualizarFiltrosDashboard() {
    preencherFiltroMes();
    preencherFiltroDia();
    const tipo = $("tipoVisualizacao").value;
    $("campoMes").hidden = tipo === "ano";
    $("campoDia").hidden = tipo !== "dia";
    aplicarFiltrosDashboard();
}

function aplicarFiltrosDashboard() {
    const tipo = $("tipoVisualizacao").value;
    const ano = $("anoFiltro").value, mes = $("mesFiltro").value, dia = $("diaFiltro").value;
    const filtrados = dados.filter(row => {
        const d = excelDateToJSDate(getData(row));
        if (!d) return false;
        if (ano && d.getFullYear() != ano) return false;
        if (tipo !== "ano" && mes !== "" && d.getMonth() != mes) return false;
        if (tipo === "dia" && dia !== "" && d.getDate() != dia) return false;
        return true;
    });
    processarDashboard(filtrados, tipo);
}

function processarDashboard(lista, tipo) {
    const vazio = dados.length === 0;
    $("dashVazio").hidden = !vazio;
    $("dashConteudo").hidden = vazio;
    charts.forEach(c => c.destroy());
    charts = [];
    if (vazio) return;

    const contar = (obj, chave) => { obj[chave] = (obj[chave] || 0) + 1; };
    const tipos = {}, falhas = {}, setores = {}, corretivas = {};
    let concluidas = 0, pendentes = 0, totalMin = 0, comDuracao = 0;

    // Eixo completo do período, inclusive os dias/horas sem manutenção.
    const ano = Number($("anoFiltro").value), mes = Number($("mesFiltro").value);
    let rotulos, titulos, indice, tituloGrafico;
    if (tipo === "ano") {
        rotulos = MESES;
        titulos = MESES.map((m, i) => `${m}/${ano}`);
        indice = d => d.getMonth();
        tituloGrafico = "Manutenções por mês";
    } else if (tipo === "mes") {
        const n = new Date(ano, mes + 1, 0).getDate();
        rotulos = Array.from({ length: n }, (_, i) => dois(i + 1));
        titulos = rotulos.map((r, i) => `${r}/${dois(mes + 1)} (${DIAS_SEMANA[new Date(ano, mes, i + 1).getDay()]})`);
        indice = d => d.getDate() - 1;
        tituloGrafico = `Manutenções por dia — ${MESES[mes]}/${ano}`;
    } else {
        rotulos = Array.from({ length: 24 }, (_, h) => `${dois(h)}h`);
        titulos = rotulos.map(r => `${r} – ${r.replace("h", "")}:59`);
        indice = d => d.getHours();
        tituloGrafico = "Manutenções por hora";
    }
    const serie = rotulos.map(() => 0);

    lista.forEach(row => {
        const t = getTipo(row) || "Não informado";
        contar(tipos, t);
        if (contaComoFalha(t)) {
            contar(falhas, getFalha(row) || "Não informado");
            contar(setores, getSetor(row) || "Não informado");
        }
        if (normalizarTexto(t).includes("corretiva")) contar(corretivas, getEquipamento(row) || "Não informado");

        const d = excelDateToJSDate(getData(row));
        if (d) serie[indice(d)]++;

        if (estaConcluida(row)) {
            concluidas++;
            const m = duracaoParada(row);
            if (m !== null) { totalMin += m; comDuracao++; }
        } else {
            pendentes++;
        }
    });

    $("concluidas").textContent = concluidas;
    $("pendentes").textContent = pendentes;
    $("tempoResposta").textContent = formatarDuracao(comDuracao ? Math.round(totalMin / comDuracao) : 0);
    atualizarMeta(lista, tipo, concluidas);
    const parada = atualizarResumoParada(tipo);

    if (!window.Chart) {
        toast("Os gráficos não carregaram (sem internet?). Os números continuam corretos.", "erro");
        return;
    }
    charts.push(
        criarGraficoPrincipal("porPeriodo", rotulos, serie, titulos, tituloGrafico),
        criarRosca("tipoIntervencao", tipos, "Tipos de intervenção"),
        criarRosca("tipoFalha", falhas, "Tipos de falha"),
        criarBarras("setor", setores, "Falhas por setor"),
        criarBarras("corretivaEquipamento", corretivas, "Corretivas por equipamento (top 10)", { horizontal: true, top: 10 }),
        criarGraficoParada(parada, lista, tipo)
    );
}

/* ---------- Tempo de parada: comparação entre os meses ---------- */

// Média, total e quantidade de paradas (manutenções concluídas com tempo de paragem) de um mês.
function paradaDoMes(ano, mes) {
    let total = 0, n = 0;
    dados.forEach(r => {
        if (!estaConcluida(r)) return;
        const d = excelDateToJSDate(getData(r));
        if (!d || d.getFullYear() !== ano || d.getMonth() !== mes) return;
        const m = duracaoParada(r);
        if (m === null) return;
        total += m;
        n++;
    });
    return { ano, mes, n, total, media: n ? Math.round(total / n) : null };
}

// Mês anterior com dados (pula meses sem paradas, inclusive na virada do ano).
function mesAnteriorComDados(ano, mes) {
    for (let i = 1; i <= 24; i++) {
        const d = new Date(ano, mes - i, 1);
        const p = paradaDoMes(d.getFullYear(), d.getMonth());
        if (p.n) return p;
    }
    return null;
}

const nomeMes = p => `${MESES[p.mes]}/${p.ano}`;

function variacao(atual, anterior) {
    if (!atual || !anterior || !anterior.media) return null;
    return Math.round((atual.media - anterior.media) / anterior.media * 100);
}

function atualizarResumoParada(tipo) {
    const ano = Number($("anoFiltro").value);
    const meses = MESES.map((_, m) => paradaDoMes(ano, m));
    const comDados = meses.filter(p => p.n);

    // Mês de referência: o selecionado (Mês/Dia) ou o último do ano com paradas (Ano).
    let ref = tipo === "ano" ? comDados[comDados.length - 1] : meses[Number($("mesFiltro").value)];
    if (ref && !ref.n) ref = null;
    const anterior = ref ? mesAnteriorComDados(ref.ano, ref.mes) : null;
    const v = variacao(ref, anterior);

    $("paradaSub").textContent = `Comparação entre máquinas e meses de ${ano}`;
    $("paradaRef").textContent = ref ? `Média em ${nomeMes(ref)}` : "Sem paradas registradas";
    $("paradaValor").textContent = ref ? formatarDuracao(ref.media) : "—";

    const elVar = $("paradaVar");
    if (v === null) {
        elVar.textContent = ref ? "Sem mês anterior para comparar" : "";
        elVar.className = "trend-var flat";
    } else if (v === 0) {
        elVar.textContent = `= igual a ${nomeMes(anterior)}`;
        elVar.className = "trend-var flat";
    } else {
        elVar.textContent = `${v < 0 ? "▼" : "▲"} ${Math.abs(v)}% vs ${nomeMes(anterior)}`;
        elVar.className = `trend-var ${v < 0 ? "down" : "up"}`;
    }
    elVar.hidden = !elVar.textContent;

    // Tendência do ano: reta de mínimos quadrados sobre as médias mensais.
    let tendencia = "";
    if (comDados.length >= 3) {
        const xs = comDados.map(p => p.mes), ys = comDados.map(p => p.media);
        const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
        const inclinacao = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / xs.reduce((s, x) => s + (x - mx) ** 2, 0);
        const porMes = my ? inclinacao / my * 100 : 0;
        tendencia = Math.abs(porMes) < 3 ? "Tendência no ano: estável"
            : porMes < 0 ? `Tendência no ano: em queda (≈${Math.abs(Math.round(porMes))}% ao mês)`
            : `Tendência no ano: em alta (≈${Math.round(porMes)}% ao mês)`;
    }
    $("paradaTendencia").textContent = tendencia;

    return { ano, ref };
}

// Soma e quantidade de paradas da lista (um ano ou menos), por máquina → mês → tipo.
function paradaPorMaquina(lista) {
    const maquinas = new Map();
    const somar = (alvo, min) => { alvo.total += min; alvo.n++; };
    lista.forEach(r => {
        if (!estaConcluida(r)) return;
        const d = excelDateToJSDate(getData(r));
        if (!d) return;
        const min = duracaoParada(r);
        if (min === null) return;
        const nome = String(getEquipamento(r) || "Não informado").trim();
        const chave = normalizarTexto(nome);
        if (!maquinas.has(chave)) maquinas.set(chave, { nome, meses: [] });
        const mes = maquinas.get(chave).meses[d.getMonth()] ||= { total: 0, n: 0, tipos: {} };
        somar(mes, min);
        somar(mes.tipos[getTipo(r) || "Não informado"] ||= { total: 0, n: 0 }, min);
    });
    return [...maquinas.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

function criarGraficoParada({ ano, ref }, lista, tipo) {
    const horas = m => m === null ? null : Math.round(m / 6) / 10;
    const paradas = n => `${n} ${n === 1 ? "parada" : "paradas"}`;
    const maquinas = paradaPorMaquina(lista);
    // Visão Ano mostra os 12 meses; Mês e Dia mostram só o período selecionado.
    const mes = Number($("mesFiltro").value);
    const meses = tipo === "ano" ? MESES.map((_, m) => m) : [mes];
    const dia = tipo === "dia" ? `${dois(Number($("diaFiltro").value))}/${dois(mes + 1)}/${ano}` : null;
    $("paradaSub").textContent = tipo === "ano" ? `Tempo total parado por máquina em ${ano}`
        : `Tempo total parado por máquina em ${dia || `${MESES[mes]}/${ano}`}`;

    return new Chart($("paradaMensal"), {
        type: "bar",
        data: {
            labels: meses.map(m => MESES[m]),
            datasets: [
                // shortcut: CORES tem 10 cores; com mais máquinas elas se repetem (filtro por máquina se incomodar).
                ...maquinas.map((maq, i) => ({
                    type: "bar",
                    label: maq.nome,
                    data: meses.map(m => maq.meses[m] ? horas(maq.meses[m].total) : null),
                    backgroundColor: CORES[i % CORES.length],
                    borderColor: meses.map(m => ref && ref.mes === m ? "#1e293b" : "transparent"),
                    borderWidth: 1,
                    borderRadius: 3,
                    maxBarThickness: 28,
                    skipNull: true
                }))
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: "bottom", labels: { usePointStyle: true, boxHeight: 8 } },
                tooltip: {
                    callbacks: {
                        title: itens => itens.length ? `${maquinas[itens[0].datasetIndex].nome} — ${dia || `${MESES[meses[itens[0].dataIndex]]}/${ano}`}` : "",
                        label: c => {
                            const p = maquinas[c.datasetIndex].meses[meses[c.dataIndex]];
                            return [
                                ` Total parado: ${formatarDuracao(p.total)} (${paradas(p.n)})`,
                                ` Média: ${formatarDuracao(Math.round(p.total / p.n))} por parada`,
                                ...Object.entries(p.tipos).map(([t, v]) => ` • ${t}: ${paradas(v.n)}, ${formatarDuracao(v.total)}`)
                            ];
                        }
                    }
                }
            },
            scales: {
                y: { ...eixoContagem(), ticks: { callback: v => `${v}h` } },
                x: { grid: { display: false } }
            }
        }
    });
}

function eixoContagem() {
    return { beginAtZero: true, ticks: { precision: 0 }, grid: { color: "#eef2f7" }, border: { display: false } };
}

function criarGraficoPrincipal(id, rotulos, valores, titulos, titulo) {
    return new Chart($(id), {
        type: "bar",
        data: { labels: rotulos, datasets: [{ label: "Manutenções", data: valores, backgroundColor: AZUL, borderRadius: 4, maxBarThickness: 46 }] },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                title: { display: true, text: titulo },
                legend: { display: false },
                tooltip: { callbacks: { title: itens => titulos[itens[0].dataIndex] } }
            },
            scales: { y: eixoContagem(), x: { grid: { display: false } } }
        }
    });
}

function criarRosca(id, obj, titulo) {
    const entradas = Object.entries(obj).sort((a, b) => b[1] - a[1]);
    const total = entradas.reduce((s, e) => s + e[1], 0);
    const pct = v => total ? Math.round(v / total * 100) : 0;
    return new Chart($(id), {
        type: "doughnut",
        data: {
            labels: entradas.map(e => e[0]),
            datasets: [{ data: entradas.map(e => e[1]), backgroundColor: CORES, borderColor: "#fff", borderWidth: 2 }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: "58%",
            plugins: {
                title: { display: true, text: titulo },
                legend: {
                    // Legenda ao lado quando o cartão é largo; embaixo quando é estreito.
                    position: ($(id).parentElement.clientWidth || 0) > 440 ? "right" : "bottom",
                    labels: {
                        usePointStyle: true,
                        pointStyle: "rectRounded",
                        padding: 10,
                        generateLabels(chart) {
                            const base = Chart.overrides.doughnut.plugins.legend.labels.generateLabels(chart);
                            return base.map(l => ({ ...l, text: `${l.text}  ${entradas[l.index][1]} (${pct(entradas[l.index][1])}%)` }));
                        }
                    }
                },
                tooltip: { callbacks: { label: c => ` ${c.label}: ${c.raw} (${pct(c.raw)}%)` } },
                datalabels: {
                    color: "#fff",
                    font: { weight: "700", size: 12 },
                    formatter: v => pct(v) >= 7 ? pct(v) + "%" : ""
                }
            }
        },
        plugins: window.ChartDataLabels ? [ChartDataLabels] : []
    });
}

function criarBarras(id, obj, titulo, { horizontal = false, top = 0 } = {}) {
    let entradas = Object.entries(obj).sort((a, b) => b[1] - a[1]);
    if (top) entradas = entradas.slice(0, top);
    const valor = horizontal ? "x" : "y", categoria = horizontal ? "y" : "x";
    return new Chart($(id), {
        type: "bar",
        data: {
            labels: entradas.map(e => e[0]),
            datasets: [{ label: "Manutenções", data: entradas.map(e => e[1]), backgroundColor: AZUL, borderRadius: 4, maxBarThickness: 36 }]
        },
        options: {
            indexAxis: horizontal ? "y" : "x",
            responsive: true,
            maintainAspectRatio: false,
            plugins: { title: { display: true, text: titulo }, legend: { display: false } },
            scales: { [valor]: eixoContagem(), [categoria]: { grid: { display: false } } }
        }
    });
}

function atualizarMeta(lista, tipo, concluidasNoFiltro) {
    const pct = Math.min(100, Math.max(0, Number($("percentualMeta").value) || 0));
    let total = lista.length, concluidas = concluidasNoFiltro, periodo = tipo === "ano" ? "do ano" : "do mês";

    if (tipo === "dia") {
        // No dia, a meta continua sendo a do mês selecionado.
        const ano = $("anoFiltro").value, mes = $("mesFiltro").value;
        const doMes = dados.filter(r => {
            const d = excelDateToJSDate(getData(r));
            return d && d.getFullYear() == ano && d.getMonth() == mes;
        });
        total = doMes.length;
        concluidas = doMes.filter(estaConcluida).length;
    }

    const meta = Math.round(total * pct / 100);
    const progresso = meta > 0 ? Math.round(concluidas / meta * 100) : (total ? 100 : 0);
    const atingida = total > 0 && concluidas >= meta;

    $("metaValor").textContent = total ? `${progresso}%` : "—";
    $("metaBarra").style.width = `${Math.min(100, progresso)}%`;
    $("metaBarra").classList.toggle("ok", atingida);
    $("metaDetalhe").textContent = total
        ? `${concluidas} concluídas de uma meta de ${meta} (${pct}% das ${total} ${periodo})`
        : "Sem manutenções no período";
    const status = $("metaStatus");
    status.textContent = !total ? "" : atingida ? "✓ Meta atingida" : `Faltam ${meta - concluidas} para a meta`;
    status.className = `meta-status ${atingida ? "ok" : "falta"}`;
}

/* ============================================================
   EXCEL
   ============================================================ */
function exigirXlsx() {
    if (window.XLSX) return true;
    toast("A biblioteca do Excel não carregou. Verifique a internet e recarregue a página.", "erro");
    return false;
}

function aoEscolherExcel(file) {
    if (!file) return;
    if (dados.length && !confirm(`Importar vai substituir os ${dados.length} registros atuais pelos do arquivo "${file.name}".\nDeseja continuar?`)) {
        return toast("Importação cancelada.", "info");
    }
    importarExcel(file);
}

// Se alguém reescrever a célula no Sheets, a data ISO pode virar número de série: converte de volta.
const textoIso = v => v instanceof Date ? v.toISOString() : typeof v === "number" ? (excelDateToJSDate(v)?.toISOString() ?? "") : String(v ?? "").trim();

// Qual folha é qual, pelo nome (sem acentos). Sem folha "Manutenção", vale a primeira que sobrar.
function localizarAbas(nomes) {
    const tem = (n, t) => normalizarTexto(n).includes(t);
    const manut0 = nomes.find(n => tem(n, "manutencao"));
    const estoque = nomes.find(n => n !== manut0 && tem(n, "estoque"));
    const equip = nomes.find(n => n !== manut0 && n !== estoque && tem(n, "equip"));
    return { manut: manut0 ?? nomes.find(n => n !== estoque && n !== equip), estoque, equip };
}

// Lê qualquer .xlsx (Excel, LibreOffice, openpyxl…). Lança erro se o ficheiro não for um .xlsx válido.
const lerWorkbook = bytes => lerPlanilha(XLSX.read(bytes, { type: "array", cellDates: true }));

// Recebe um workbook (de um .xlsx ou montado a partir do Google Sheets) e devolve os registros padronizados, com ID.
function lerPlanilha(wb) {
    const nomes = wb.SheetNames;
    if (!nomes.length) throw new Error("o ficheiro não tem folhas");
    const { manut: nomeManut, estoque: nomeEstoque, equip: nomeEquip } = localizarAbas(nomes);
    const usadas = [nomeManut, nomeEstoque, nomeEquip];

    // Ignora linhas em branco (comuns em ficheiros de outras ferramentas) e espaços nos cabeçalhos.
    const folha = nome => !nome ? [] : XLSX.utils.sheet_to_json(wb.Sheets[nome], { defval: "" })
        .map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.trim(), v])))
        .filter(r => Object.values(r).some(v => String(v).trim() !== ""));
    const extras = (obj, conhecidas) => Object.fromEntries(Object.entries(obj).filter(([k]) => !conhecidas.includes(k)));
    let semId = 0;
    const comId = (obj, campo, original, gerar, chave) => {
        obj[campo] = String(original.ID ?? "").trim();
        if (!obj[campo]) { obj[campo] = gerar(chave(obj)); semId++; }
        return obj;
    };
    const separar = (lista, apagado) => [lista.filter(x => !apagado(x)), lista.filter(apagado)];

    // Manutenções: mantém todas as colunas originais e padroniza as que a app usa.
    const gerarM = geradorIdLegado();
    const [vivosM, apagM] = separar(folha(nomeManut).map(original => {
        const row = { ...original };
        const r = {
            ...row,
            "Data de Criação": excelDateToJSDate(getDataCriacao(row) || getData(row)) || new Date(),
            "Hora de Início": excelDateToJSDate(getHoraInicio(row)) || null,
            "Hora de Conclusão": excelDateToJSDate(getHoraConclusao(row)) || excelDateToJSDate(getDataConclusao(row)) || "",
            "Manutenção": String(getManutencao(row) || ""),
            "Equipamento": String(getEquipamento(row) || ""),
            "Setor": String(getSetor(row) || "").replace(/,+$/, "").trim(),
            "Tipo de Manutenção": String(getTipo(row) || ""),
            "Tipo de Falha": String(getFalha(row) || ""),
            "Estado": String(getEstado(row) || "Pendente").trim(),
            "AtualizadoEm": textoIso(original.AtualizadoEm),
            "ApagadoEm": textoIso(original.ApagadoEm)
        };
        return comId(r, "ID", original, gerarM, chaveManut);
    }), r => r.ApagadoEm);

    const gerarE = geradorIdLegado();
    const conhecidasE = ["Item", "Número Série", "Numero Série", "Número de Série", "Equipamento", "Local", "Quantidade", "ID", "AtualizadoEm", "ApagadoEm"];
    const [vivosE, apagE] = separar(folha(nomeEstoque).map(item => {
        const raw = item["Quantidade"];
        const qtd = raw === "" || raw === null ? 0 : Number(raw);
        const o = {
            nome: String(item["Item"] || ""),
            serie: String(item["Número Série"] || item["Numero Série"] || item["Número de Série"] || ""),
            equipamento: String(item["Equipamento"] || ""),
            local: String(item["Local"] || ""),
            quantidade: Number.isFinite(qtd) && qtd >= 0 ? qtd : 0,
            atualizadoEm: textoIso(item.AtualizadoEm),
            apagadoEm: textoIso(item.ApagadoEm),
            extra: extras(item, conhecidasE)
        };
        return comId(o, "id", item, gerarE, chaveItem);
    }), x => x.apagadoEm);

    const gerarQ = geradorIdLegado();
    const conhecidasQ = ["nome", "Equipamento", "setor", "Setor", "Ferramenta", "ferramenta", "ID", "AtualizadoEm", "ApagadoEm"];
    const [vivosQ, apagQ] = separar(folha(nomeEquip).map(eq => {
        const nome = String(eq.nome || eq.Equipamento || "").trim();
        const marca = eq.Ferramenta ?? eq.ferramenta;
        // Arquivo antigo, sem a coluna: mantém a marca que já existia no app.
        const ferramenta = marca === undefined
            ? equipamentos.some(e => e.ferramenta && normalizarTexto(e.nome) === normalizarTexto(nome))
            : /^(true|sim|1)$/i.test(String(marca).trim());
        const o = {
            nome, setor: String(eq.setor || eq.Setor || "").trim(), ferramenta,
            atualizadoEm: textoIso(eq.AtualizadoEm), apagadoEm: textoIso(eq.ApagadoEm), extra: extras(eq, conhecidasQ)
        };
        return nome ? comId(o, "id", eq, gerarQ, e => e.nome) : null;
    }).filter(Boolean), x => x.apagadoEm);

    const outras = {};
    nomes.filter(n => !usadas.includes(n)).forEach(n => {
        outras[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: "", raw: true });
    });
    return {
        dados: vivosM, estoque: vivosE, equipamentos: vivosQ,
        apagados: { manut: apagM, estoque: apagE, equip: apagQ },
        outras, semId, temEstoque: !!nomeEstoque, temEquip: !!nomeEquip
    };
}

// Troca os dados em memória e no navegador por um conjunto novo (importação ou download do Drive).
function aplicarEstado(e) {
    dados = e.dados;
    estoque = e.estoque;
    equipamentos = e.equipamentos;
    apagados = e.apagados;
    outrasAbas = e.outras || {};
    normalizarHorariosExistentes();
    selManut = selItem = selEquip = null;
    salvarLocal(CHAVE_DADOS_LOCAL, dados);
    salvarLocal(CHAVE_ESTOQUE, estoque);
    salvarLocal(CHAVE_EQUIPAMENTOS, equipamentos);
    salvarLocal(CHAVE_APAGADOS, apagados);
    atualizarTudo();
}

function importarExcel(file, { silencioso = false } = {}) {
    if (!file || !exigirXlsx()) return;
    const reader = new FileReader();
    reader.onerror = () => toast("Não foi possível ler o arquivo Excel.", "erro");
    reader.onload = e => {
        try {
            const bytes = new Uint8Array(e.target.result);
            const lido = lerWorkbook(bytes);
            if (!lido.dados.length && !lido.apagados.manut.length && !lido.estoque.length && !lido.equipamentos.length) {
                return toast("O Excel está vazio ou não tem registros de manutenção.", "erro");
            }
            if (!silencioso) {
                // O que vem do arquivo vale: carimba como editado agora para vencer o merge com o Drive.
                const agora = agoraISO();
                [...lido.dados, ...lido.estoque, ...lido.equipamentos].forEach(x => { if ("ID" in x) x.AtualizadoEm = agora; else x.atualizadoEm = agora; });
            }
            aplicarEstado({
                dados: lido.dados,
                estoque: lido.temEstoque ? lido.estoque : estoque,
                equipamentos: lido.temEquip ? lido.equipamentos : equipamentos,
                apagados: {
                    manut: lido.apagados.manut,
                    estoque: lido.temEstoque ? lido.apagados.estoque : apagados.estoque,
                    equip: lido.temEquip ? lido.apagados.equip : apagados.equip
                },
                outras: { ...outrasAbas, ...lido.outras }
            });
            if (!silencioso) notificarAlteracao();

            // Cópia do arquivo para recuperar os dados se o navegador perder a lista.
            try {
                let bin = "";
                for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
                localStorage.setItem(CHAVE_ULTIMO_EXCEL, btoa(bin));
            } catch (erroCopia) {
                console.warn("Não foi possível guardar a cópia do Excel:", erroCopia);
            }
            if (!silencioso) toast(`Importação concluída: ${dados.length} manutenções, ${estoque.length} itens de estoque, ${equipamentos.length} equipamentos.`);
        } catch (erro) {
            console.error("Erro ao importar Excel:", erro);
            toast(`Falha na importação: ${erro.message}. Os dados anteriores foram mantidos.`, "erro");
        }
    };
    reader.readAsArrayBuffer(file);
}


function carregarUltimoExcel() {
    const base64 = localStorage.getItem(CHAVE_ULTIMO_EXCEL);
    if (!base64) return;
    try {
        const bin = atob(base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        importarExcel(new File([bytes], "ultimo_excel.xlsx"), { silencioso: true });
    } catch (erro) {
        console.error("Erro ao recuperar o último Excel:", erro);
    }
}

// Monta o ficheiro completo: registros vivos + apagados (ApagadoEm), colunas extra e folhas extra.
// Serve para exportar e para gravar no Drive.
function construirWorkbook() {
    const wb = XLSX.utils.book_new();
    const ehData = col => /(data|hora|inicio|conclusao|fim)/.test(normalizarTexto(col));
    const todas = [...dados, ...apagados.manut];

    // Colunas na ordem do formulário; as outras colunas do Excel original ficam no fim.
    const campos = {
        "Data de Criação": r => excelDateToJSDate(getDataCriacao(r) || getData(r)) || "",
        "Manutenção": r => getManutencao(r) || "",
        "Equipamento": r => getEquipamento(r) || "",
        "Setor": r => getSetor(r) || "",
        "Tipo de Manutenção": r => getTipo(r) || "",
        "Tipo de Falha": r => getFalha(r) || "",
        "Frequencia": r => getFrequencia(r) || "",
        "Estado": r => getEstado(r) || "Pendente",
        [COL_PARAGEM]: r => duracaoMin(r) ?? "",
        "ID": r => r.ID ?? "",
        "AtualizadoEm": r => r.AtualizadoEm ?? "",
        "ApagadoEm": r => r.ApagadoEm ?? ""
    };
    // Início/conclusão antigos foram substituídos pelo tempo de paragem: só saem se estiverem vazios em todas as linhas.
    const antigas = /inicio|conclusao|hora final|fim defeito|^(hora )?fim$/;
    const usadas = new Set();
    todas.forEach(r => { for (const [c, v] of Object.entries(r)) if (String(v ?? "").trim() !== "") usadas.add(c); });
    const linhas = todas.map(row => {
        const copia = {};
        for (const [col, valor] of Object.entries(campos)) copia[col] = valor(row);
        for (const [col, valor] of Object.entries(row)) {
            if (col in copia || (antigas.test(normalizarTexto(col)) && !usadas.has(col))) continue;
            copia[col] = (ehData(col) && excelDateToJSDate(valor)) || valor;
        }
        return copia;
    });
    const ws1 = XLSX.utils.json_to_sheet(linhas, { header: Object.keys(campos) });
    if (ws1["!ref"]) {
        const r = XLSX.utils.decode_range(ws1["!ref"]);
        for (let c = r.s.c; c <= r.e.c; c++) {
            const cab = ws1[XLSX.utils.encode_cell({ r: r.s.r, c })];
            if (!cab || !ehData(cab.v)) continue;
            for (let l = r.s.r + 1; l <= r.e.r; l++) {
                const cel = ws1[XLSX.utils.encode_cell({ r: l, c })];
                if (cel && cel.t !== "s") cel.z = "dd/mm/yyyy";
            }
        }
    }
    XLSX.utils.book_append_sheet(wb, ws1, "Manutenção");

    const cabEstoque = ["Item", "Número Série", "Equipamento", "Local", "Quantidade", "ID", "AtualizadoEm", "ApagadoEm"];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([...estoque, ...apagados.estoque].map(i => ({
        "Item": i.nome, "Número Série": i.serie, "Equipamento": i.equipamento, "Local": i.local, "Quantidade": i.quantidade,
        "ID": i.id ?? "", "AtualizadoEm": i.atualizadoEm ?? "", "ApagadoEm": i.apagadoEm ?? "", ...i.extra
    })), { header: cabEstoque }), "Estoque");

    const cabEquip = ["Equipamento", "Setor", "Ferramenta", "ID", "AtualizadoEm", "ApagadoEm"];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([...equipamentos, ...apagados.equip].map(e => ({
        "Equipamento": e.nome, "Setor": e.setor, "Ferramenta": e.ferramenta ? "Sim" : "Não",
        "ID": e.id ?? "", "AtualizadoEm": e.atualizadoEm ?? "", "ApagadoEm": e.apagadoEm ?? "", ...e.extra
    })), { header: cabEquip }), "Equipamentos");

    for (const [nome, aoa] of Object.entries(outrasAbas)) {
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa, { cellDates: true }), nome);
    }
    return wb;
}

const bytesXlsx = () => XLSX.write(construirWorkbook(), { bookType: "xlsx", type: "array", cellDates: true });

function exportarExcel() {
    if (!exigirXlsx()) return;
    try {
        XLSX.writeFile(construirWorkbook(), "dados_manutencao.xlsx", { cellDates: true });
        toast("Excel exportado.");
    } catch (erro) {
        console.error("Erro ao exportar Excel:", erro);
        toast(`Falha ao exportar: ${erro.message}`, "erro");
    }
}

/* ============================================================
   INÍCIO
   ============================================================ */
function atualizarTudo() {
    atualizarListasAuxiliares();
    preencherFiltroAno();
    atualizarFiltrosDashboard();
    renderManut();
    renderEstoque();
    renderEquip();
}

function ligarEventos() {
    window.addEventListener("hashchange", () => mostrarPagina(paginaDoHash()));

    // Dashboard
    $("tipoVisualizacao").addEventListener("change", atualizarFiltrosDashboard);
    $("anoFiltro").addEventListener("change", atualizarFiltrosDashboard);
    $("mesFiltro").addEventListener("change", atualizarFiltrosDashboard);
    $("diaFiltro").addEventListener("change", aplicarFiltrosDashboard);
    $("percentualMeta").addEventListener("input", () => {
        localStorage.setItem(CHAVE_META, $("percentualMeta").value);
        aplicarFiltrosDashboard();
    });
    $("ficheiroExcel").addEventListener("change", e => { aoEscolherExcel(e.target.files[0]); e.target.value = ""; });
    $("btnExportar").addEventListener("click", exportarExcel);

    // Manutenções
    document.querySelectorAll(".tab").forEach(t => t.addEventListener("click", () => trocarAba(t.dataset.tab)));
    $("procuraManut").addEventListener("input", e => { busca.manut = e.target.value; renderManut(); });
    $("btnNovaManut").addEventListener("click", () => abrirModalManut());
    $("btnEditarManut").addEventListener("click", () => selManut && abrirModalManut(selManut));
    $("btnExcluirManut").addEventListener("click", excluirManut);
    $("formManut").addEventListener("submit", salvarManut);
    $("novoTipo").addEventListener("change", atualizarCampoFrequencia);
    $("novoTipo").addEventListener("change", atualizarCampoFalha);
    $("novoEquipamento").addEventListener("change", e => {
        const eq = equipamentos.find(x => x.nome === e.target.value);
        if (eq?.setor) definirSelect($("novoSetor"), eq.setor);
    });

    // Estoque
    $("procuraEstoque").addEventListener("input", e => { busca.estoque = e.target.value; renderEstoque(); });
    $("btnNovoItem").addEventListener("click", () => abrirModalItem());
    $("btnEditarItem").addEventListener("click", () => selItem && abrirModalItem(selItem));
    $("btnExcluirItem").addEventListener("click", excluirItem);
    $("formItem").addEventListener("submit", salvarItem);

    // Equipamentos
    $("procuraEquip").addEventListener("input", e => { busca.equip = e.target.value; renderEquip(); });
    $("btnNovoEquip").addEventListener("click", () => abrirModalEquip());
    $("btnEditarEquip").addEventListener("click", () => selEquip && abrirModalEquip(selEquip));
    $("btnExcluirEquip").addEventListener("click", excluirEquip);
    $("formEquip").addEventListener("submit", salvarEquip);

    // Modais: botão fechar, clique fora e tecla Esc
    document.querySelectorAll(".modal").forEach(m => {
        m.addEventListener("mousedown", e => { if (e.target === m) fecharModal(m.id); });
        m.querySelectorAll("[data-fechar]").forEach(b => b.addEventListener("click", () => fecharModal(m.id)));
    });
    document.addEventListener("keydown", e => {
        if (e.key !== "Escape") return;
        const abertos = [...document.querySelectorAll(".modal:not([hidden])")];
        if (abertos.length) fecharModal(abertos[abertos.length - 1].id);
    });
}

function iniciar() {
    const salvos = lerLista(CHAVE_DADOS_LOCAL);
    if (salvos) {
        dados = salvos;
        normalizarHorariosExistentes();
    }
    estoque = lerLista(CHAVE_ESTOQUE) || [];
    equipamentos = lerLista(CHAVE_EQUIPAMENTOS) || [];
    try {
        const a = JSON.parse(localStorage.getItem(CHAVE_APAGADOS));
        if (a && Array.isArray(a.manut) && Array.isArray(a.estoque) && Array.isArray(a.equip)) apagados = a;
    } catch { /* sem apagados guardados */ }
    // Dados de versões antigas ganham ID; ficam pendentes para entrar no Drive na primeira gravação.
    if (garantirIds()) {
        salvarLocal(CHAVE_DADOS_LOCAL, dados);
        salvarLocal(CHAVE_ESTOQUE, estoque);
        salvarLocal(CHAVE_EQUIPAMENTOS, equipamentos);
        notificarAlteracao();
    }
    const meta = localStorage.getItem(CHAVE_META);
    if (meta !== null) $("percentualMeta").value = meta;

    ligarEventos();
    atualizarTudo();
    mostrarPagina(paginaDoHash());

    // Sem lista salva, mas com a cópia do último Excel: recupera a partir dela.
    if (!salvos) carregarUltimoExcel();

    iniciarSync();
}

iniciar();
