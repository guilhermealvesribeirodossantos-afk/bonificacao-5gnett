import { jsPDF } from "jspdf";
import { autoTable } from "jspdf-autotable";

// 5GNETT legacy logic adapted for the React shell.
// This file is loaded after App.jsx mounts the existing interface.
// The original logic is intentionally preserved to avoid changing the application's behavior.

// 5GNETT — CONTROLE DE ATENDIMENTOS | SCRIPT.JS

const STORAGE_KEY = "5gnett_atendimentos_v2";
const LEGACY_KEY = "5gnett_atendimentos_v1";

const SUPABASE_URL = "https://zgeenyqdbtxzkorfkmnq.supabase.co";
const SUPABASE_KEY = "sb_publishable_H2YIRxy8bVpA6UhUx2G2Yg_unN0ziVe";
const SUPABASE_TABLE = "atendimentos";
const SUPABASE_PONTOS_ARQUIVADOS_TABLE =
  "atendimentos_pontos_arquivados";
const FUSO_HORARIO_BRASILIA = "America/Sao_Paulo";
const FORMATADOR_COMPETENCIA_BRASILIA = new Intl.DateTimeFormat("en-US", {
  timeZone: FUSO_HORARIO_BRASILIA,
  year: "numeric",
  month: "2-digit"
});

const SUPABASE_FOTOS_BUCKET = "fotos-equipe";
const FOTO_GERENCIA_ARQUIVO = "gerencia-perfil";
const FOTOS_EQUIPE = {
  Guilherme: "guilherme.png",
  Ronald: "ronald.jpg",
  Ivo: "ivo.jpg",
  Juarez: "juarez.jpg"
};

function urlFotoEquipe(nome) {
  const arquivo = FOTOS_EQUIPE[nome];
  if (!arquivo) return "";
  return `${SUPABASE_URL}/storage/v1/object/public/${SUPABASE_FOTOS_BUCKET}/${arquivo}`;
}

let atendimentos = [];
let pontosAtendimentosArquivados = [];
let fechamentosPontosEquipe = [];
let historicoPontosCarregado = false;
let carregandoHistoricoPontos = false;
let erroHistoricoPontos = "";

// Base analítica separada da tabela.
// Nesta Etapa 1 ela recebe o mesmo snapshot completo do Supabase.
// Na Etapa 2, a tabela poderá buscar apenas a página necessária sem
// alterar Equipe, Bonificação, Relatórios, Dashboard ou Fechamento Mensal.
let atendimentosAnaliticos = [];

let editandoId = null;
let bancoOnline = false;
let sessaoGerencia = null;
let gerenciaAutorizada = false;

let paginaAtendimentosAtual = 1;
let itensPorPaginaAtendimentos = 50;

// Paginação real da tabela no Supabase.
// A base analítica continua separada para Equipe, Bonificação,
// Relatórios, Dashboard e Fechamento Mensal.
let atendimentosPagina = [];
let totalAtendimentosServidor = 0;
let paginacaoServidorAtiva = false;
let carregandoPaginaAtendimentos = false;
let atendimentosVisiveisPagina = [];
const atendimentosSelecionados = new Map();

function atualizarControlesSelecaoAtendimentos() {
  const totalSelecionados = atendimentosSelecionados.size;
  const acoes = $("acoesSelecaoAtendimentos");
  const contador = $("contadorAtendimentosSelecionados");
  const selecionarPagina = $("selecionarAtendimentosPagina");
  const itensSelecionaveisPagina = atendimentosVisiveisPagina.filter(
    item => item.id !== null && item.id !== undefined
  );
  const selecionadosVisiveis = itensSelecionaveisPagina.filter(
    item => atendimentosSelecionados.has(String(item.id))
  ).length;

  if (acoes) acoes.hidden = totalSelecionados === 0;
  if (contador) {
    contador.textContent =
      `${totalSelecionados} ${totalSelecionados === 1 ? "selecionado" : "selecionados"}`;
  }

  if (selecionarPagina) {
    selecionarPagina.disabled = itensSelecionaveisPagina.length === 0;
    selecionarPagina.checked =
      itensSelecionaveisPagina.length > 0 &&
      selecionadosVisiveis === itensSelecionaveisPagina.length;
    selecionarPagina.indeterminate =
      selecionadosVisiveis > 0 &&
      selecionadosVisiveis < itensSelecionaveisPagina.length;
  }
}

function sincronizarSelecaoAtendimentos(registros) {
  const registrosPorId = new Map(
    registros
      .filter(item => item?.id !== null && item?.id !== undefined)
      .map(item => [String(item.id), item])
  );

  for (const id of atendimentosSelecionados.keys()) {
    const registroAtualizado = registrosPorId.get(id);
    if (registroAtualizado) {
      atendimentosSelecionados.set(id, registroAtualizado);
    } else {
      atendimentosSelecionados.delete(id);
    }
  }

  atualizarControlesSelecaoAtendimentos();
}

function totalPaginasAtendimentos(total) {
  return Math.max(1, Math.ceil(total / itensPorPaginaAtendimentos));
}

async function irParaPaginaAtendimentos(pagina) {
  const totalBase =
    paginacaoServidorAtiva
      ? totalAtendimentosServidor
      : obterFiltrados().length;

  const total =
    totalPaginasAtendimentos(totalBase);

  paginaAtendimentosAtual =
    Math.min(
      Math.max(1, Number(pagina) || 1),
      total
    );

  if (paginacaoServidorAtiva) {
    await carregarPaginaAtendimentosServidor();
  } else {
    renderizarTabela();
  }
}

async function alterarItensPorPaginaAtendimentos(valor) {
  itensPorPaginaAtendimentos =
    Number(valor) || 50;

  paginaAtendimentosAtual = 1;

  if (paginacaoServidorAtiva) {
    await carregarPaginaAtendimentosServidor();
  } else {
    renderizarTabela();
  }
}

window.irParaPaginaAtendimentos =
  irParaPaginaAtendimentos;

window.alterarItensPorPaginaAtendimentos =
  alterarItensPorPaginaAtendimentos;
const GERENCIA_UID = "f29980e0-5fbd-4d35-a374-945ed68e99fd";
const AUTH_STORAGE_KEY = "5gnett_gerencia_session";

const $ = id => document.getElementById(id);

const modal = $("modalAtendimento");
const modalRelato = $("modalRelato");
const form = $("formAtendimento");
const tabela = $("tabelaAtendimentos");

function salvarBackupLocal() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(atendimentos));
}

function headersSupabase(prefer = "") {
  const headers = {
    "apikey": SUPABASE_KEY,
    "Authorization": `Bearer ${sessaoGerencia?.access_token || SUPABASE_KEY}`,
    "Content-Type": "application/json"
  };

  if (prefer) headers["Prefer"] = prefer;
  return headers;
}

function headersSupabasePublico(prefer = "") {
  const headers = {
    "apikey": SUPABASE_KEY,
    "Authorization": `Bearer ${SUPABASE_KEY}`,
    "Content-Type": "application/json"
  };

  if (prefer) {
    headers["Prefer"] = prefer;
  }

  return headers;
}

function filtrosTabelaAtivos() {
  return Boolean(
    $("pesquisa")?.value?.trim() ||
    $("dataInicial")?.value ||
    $("dataFinal")?.value ||
    $("filtroAtendente")?.value ||
    $("filtroCanal")?.value ||
    $("filtroResolutividade")?.value ||
    $("filtroOS")?.value
  );
}

async function carregarPaginaAtendimentosServidor() {
  if (carregandoPaginaAtendimentos) return;

  // Pesquisa textual e filtros continuam usando a base completa nesta etapa,
  // garantindo exatamente o comportamento atual. A consulta paginada é usada
  // quando a listagem está sem filtros.
  if (filtrosTabelaAtivos()) {
    paginacaoServidorAtiva = false;
    renderizarTabela();
    return;
  }

  carregandoPaginaAtendimentos = true;

  try {
    const inicio =
      (paginaAtendimentosAtual - 1) *
      itensPorPaginaAtendimentos;

    const fim =
      inicio + itensPorPaginaAtendimentos - 1;

    const resposta = await fetch(
      `${SUPABASE_URL}/rest/v1/${SUPABASE_TABLE}?select=*&order=created_at.desc`,
      {
        headers: {
          ...headersSupabasePublico("count=exact"),
          "Range": `${inicio}-${fim}`,
          "Range-Unit": "items"
        }
      }
    );

    if (!resposta.ok) {
      throw new Error(await resposta.text());
    }

    const dados = await resposta.json();

    const contentRange =
      resposta.headers.get("content-range") || "";

    const totalCabecalho =
      Number(contentRange.split("/")[1]);

    atendimentosPagina =
      Array.isArray(dados)
        ? dados
        : [];

    totalAtendimentosServidor =
      Number.isFinite(totalCabecalho)
        ? totalCabecalho
        : atendimentosAnaliticos.length;

    paginacaoServidorAtiva = true;

    const totalPaginas =
      totalPaginasAtendimentos(
        totalAtendimentosServidor
      );

    if (
      paginaAtendimentosAtual >
      totalPaginas
    ) {
      paginaAtendimentosAtual =
        totalPaginas;

      carregandoPaginaAtendimentos = false;
      await carregarPaginaAtendimentosServidor();
      return;
    }

    renderizarTabela();
  } catch (erro) {
    console.error(
      "Erro na paginação do Supabase:",
      erro
    );

    // Fallback seguro: mantém o funcionamento antigo.
    paginacaoServidorAtiva = false;
    atendimentosPagina = [];
    totalAtendimentosServidor =
      atendimentosAnaliticos.length;

    renderizarTabela();
  } finally {
    carregandoPaginaAtendimentos = false;
  }
}

async function carregarAtendimentosOnline() {
  const limiteLote = 1000;
  const url =
    `${SUPABASE_URL}/rest/v1/${SUPABASE_TABLE}?select=*&order=created_at.desc,id.desc`;
  const buscarLote = async (inicio, fim) => {
    const resposta = await fetch(url, {
      headers: {
        ...headersSupabase("count=exact"),
        "Range": `${inicio}-${fim}`,
        "Range-Unit": "items"
      }
    });

    if (!resposta.ok) {
      throw new Error(await resposta.text());
    }

    return {
      dados: await resposta.json(),
      contentRange: resposta.headers.get("content-range") || ""
    };
  };

  const primeiroLote = await buscarLote(0, limiteLote - 1);
  const totalInformado = Number(
    primeiroLote.contentRange.split("/")[1]
  );
  const dados = Array.isArray(primeiroLote.dados)
    ? [...primeiroLote.dados]
    : [];
  const total = Number.isFinite(totalInformado)
    ? totalInformado
    : dados.length;

  for (
    let inicio = dados.length;
    inicio < total;
    inicio += limiteLote
  ) {
    const lote = await buscarLote(
      inicio,
      Math.min(inicio + limiteLote - 1, total - 1)
    );

    if (!Array.isArray(lote.dados) || !lote.dados.length) {
      throw new Error(
        `O Supabase retornou um lote vazio antes de carregar os ${total} registros.`
      );
    }

    dados.push(...lote.dados);
  }

  atendimentos = Array.isArray(dados)
    ? [...dados]
    : [];

  atendimentosAnaliticos = Array.isArray(dados)
    ? [...dados]
    : [];

  sincronizarSelecaoAtendimentos(dados);
  bancoOnline = true;
  salvarBackupLocal();
  atualizarTela();
  atualizarRelatorios();
  atualizarBonificacao();
  atualizarPainelEquipe();

  await carregarPaginaAtendimentosServidor();
}

async function inserirAtendimentoOnline(registro) {
  const registroComDataCriacao = {
    ...registro,
    created_at: new Date().toISOString()
  };
  const resposta = await fetch(
    `${SUPABASE_URL}/rest/v1/${SUPABASE_TABLE}`,
    {
      method: "POST",
      headers: headersSupabase("return=representation"),
      body: JSON.stringify(registroComDataCriacao)
    }
  );

  if (!resposta.ok) throw new Error(await resposta.text());
  const dados = await resposta.json();
  if (!dados[0]) throw new Error("O Supabase não retornou o atendimento salvo.");
  return dados[0];
}

async function atualizarAtendimentoOnline(id, registro) {
  const resposta = await fetch(
    `${SUPABASE_URL}/rest/v1/${SUPABASE_TABLE}?id=eq.${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      headers: headersSupabase("return=representation"),
      body: JSON.stringify(registro)
    }
  );

  if (!resposta.ok) throw new Error(await resposta.text());
  const dados = await resposta.json();
  if (!dados[0]) throw new Error("O Supabase não retornou o atendimento atualizado.");
  return dados[0];
}

async function excluirAtendimentoOnline(id) {
  const resposta = await fetch(
    `${SUPABASE_URL}/rest/v1/${SUPABASE_TABLE}?id=eq.${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      headers: headersSupabase("return=representation")
    }
  );

  if (!resposta.ok) throw new Error(await resposta.text());

  const dados = await resposta.json();
  if (!Array.isArray(dados) || !dados.length) {
    throw new Error(
      "O banco não confirmou a exclusão. O registro pode não existir ou a conta não ter permissão."
    );
  }
}

async function arquivarPontosAtendimentosOnline(registros) {
  const snapshots = registros.map(item => ({
    atendimento_id: String(item.id),
    atendente: String(item.atendente || "").trim(),
    data: String(item.data || "").slice(0, 10),
    pontos: pontosDoAtendimento(item),
    penalizacao: penalizacaoDoAtendimento(item)
  }));

  if (
    snapshots.some(item =>
      !item.atendimento_id ||
      !item.atendente ||
      !/^\d{4}-\d{2}-\d{2}$/.test(item.data)
    )
  ) {
    throw new Error(
      "Há atendimentos sem identificador, atendente ou data válida; os pontos não foram arquivados e nada foi excluído."
    );
  }

  const tamanhoLote = 100;
  for (let inicio = 0; inicio < snapshots.length; inicio += tamanhoLote) {
    const lote = snapshots.slice(inicio, inicio + tamanhoLote);
    const resposta = await fetch(
      `${SUPABASE_URL}/rest/v1/${SUPABASE_PONTOS_ARQUIVADOS_TABLE}?on_conflict=atendimento_id`,
      {
        method: "POST",
        headers: headersSupabase(
          "resolution=ignore-duplicates,return=minimal"
        ),
        body: JSON.stringify(lote)
      }
    );

    if (!resposta.ok) {
      throw new Error(
        `Não foi possível preservar os pontos antes da exclusão. ${await resposta.text()}`
      );
    }

    const arquivadosPorId = new Map(
      pontosAtendimentosArquivados.map(item => [
        String(item.atendimento_id),
        item
      ])
    );
    lote.forEach(item =>
      arquivadosPorId.set(item.atendimento_id, item)
    );
    pontosAtendimentosArquivados =
      [...arquivadosPorId.values()];
    renderizarHistoricoPontosEquipe();
  }
}

async function excluirAtendimentosOnline(ids) {
  const tamanhoLote = 100;
  const excluidos = [];

  for (let inicio = 0; inicio < ids.length; inicio += tamanhoLote) {
    const lote = ids.slice(inicio, inicio + tamanhoLote);
    const filtroIds = lote
      .map(id => encodeURIComponent(String(id)))
      .join(",");
    const resposta = await fetch(
      `${SUPABASE_URL}/rest/v1/${SUPABASE_TABLE}?id=in.(${filtroIds})`,
      {
        method: "DELETE",
        headers: headersSupabase("return=representation")
      }
    );

    if (!resposta.ok) {
      const erro = new Error(await resposta.text());
      erro.registrosExcluidos = excluidos;
      throw erro;
    }

    let dados;
    try {
      dados = await resposta.json();
    } catch (erroResposta) {
      const erro = new Error(
        "O banco não retornou a confirmação dos atendimentos excluídos."
      );
      erro.registrosExcluidos = excluidos;
      throw erro;
    }

    if (!Array.isArray(dados)) {
      const erro = new Error(
        "O banco retornou uma confirmação inválida para a exclusão."
      );
      erro.registrosExcluidos = excluidos;
      throw erro;
    }

    excluidos.push(...dados);
    const idsRetornados = new Set(
      dados.map(item => String(item.id))
    );

    if (
      dados.length !== lote.length ||
      lote.some(id => !idsRetornados.has(String(id)))
    ) {
      const erro = new Error(
        "O banco não confirmou a exclusão de todos os atendimentos selecionados."
      );
      erro.registrosExcluidos = excluidos;
      throw erro;
    }
  }

  return excluidos;
}

function headersAuth(token = "") {
  const headers = {
    "apikey": SUPABASE_KEY,
    "Content-Type": "application/json"
  };

  if (token) headers["Authorization"] = `Bearer ${token}`;
  return headers;
}

function abrirLoginGerencia() {
  $("erroLoginGerencia").hidden = true;
  $("erroLoginGerencia").textContent = "";
  $("modalLoginGerencia").classList.add("ativo");
  setTimeout(() => $("emailGerencia")?.focus(), 50);
}

function fecharLoginGerencia() {
  $("modalLoginGerencia").classList.remove("ativo");
  $("formLoginGerencia")?.reset();
  $("erroLoginGerencia").hidden = true;
}

function urlFotoGerencia() {
  return `${SUPABASE_URL}/storage/v1/object/public/${SUPABASE_FOTOS_BUCKET}/${FOTO_GERENCIA_ARQUIVO}`;
}

function fotoPadraoGerencia(elemento) {
  return elemento?.dataset?.fotoPadrao || elemento?.getAttribute("src") || "";
}

function aplicarFotoGerencia(url = "") {
  const topbar = $("fotoGerenciaTopbar");
  const preview = $("fotoGerenciaPreview");

  [topbar, preview].filter(Boolean).forEach(elemento => {
    const padrao = fotoPadraoGerencia(elemento);

    elemento.onerror = () => {
      elemento.onerror = null;
      if (padrao) elemento.src = padrao;
    };

    elemento.src = url || padrao;
  });
}

function atualizarFotoGerenciaInterface() {
  const preview = $("fotoGerenciaPreview");
  const botao = $("btnAlterarFotoGerencia");
  const status = $("statusFotoGerencia");

  if (botao) botao.disabled = !gerenciaAutorizada;

  if (status && !gerenciaAutorizada) {
    status.textContent = "Entre na Gerência para alterar a foto";
  }

  if (!gerenciaAutorizada) {
    const topbar = $("fotoGerenciaTopbar");
    if (topbar) {
      const padrao = fotoPadraoGerencia(topbar);
      if (padrao) topbar.src = padrao;
    }

    if (preview) {
      const padrao = fotoPadraoGerencia(preview);
      if (padrao) preview.src = padrao;
    }

    return;
  }

  const versao = Date.now();
  aplicarFotoGerencia(`${urlFotoGerencia()}?v=${versao}`);

  if (status) {
    status.textContent = "PNG, JPG ou WEBP";
  }
}

async function enviarFotoGerencia(arquivo) {
  if (!gerenciaAutorizada || !sessaoGerencia?.access_token) {
    alert("Entre na Gerência para alterar a foto.");
    return;
  }

  if (!arquivo) return;

  if (!["image/png", "image/jpeg", "image/webp"].includes(arquivo.type)) {
    alert("Use uma imagem PNG, JPG/JPEG ou WEBP.");
    return;
  }

  if (arquivo.size > 5 * 1024 * 1024) {
    alert("A foto deve ter no máximo 5 MB.");
    return;
  }

  const status = $("statusFotoGerencia");
  const botao = $("btnAlterarFotoGerencia");
  const input = $("inputFotoGerencia");

  if (status) status.textContent = "Enviando...";
  if (botao) botao.disabled = true;

  try {
    const resposta = await fetch(
      `${SUPABASE_URL}/storage/v1/object/${SUPABASE_FOTOS_BUCKET}/${FOTO_GERENCIA_ARQUIVO}`,
      {
        method: "POST",
        headers: {
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${sessaoGerencia.access_token}`,
          "Content-Type": arquivo.type,
          "x-upsert": "true"
        },
        body: arquivo
      }
    );

    if (!resposta.ok) {
      throw new Error(await resposta.text());
    }

    aplicarFotoGerencia(`${urlFotoGerencia()}?v=${Date.now()}`);

    if (status) status.textContent = "Foto da Gerência atualizada";
  } catch (erro) {
    console.error("Erro ao enviar foto da Gerência:", erro);

    if (status) status.textContent = "Não foi possível atualizar a foto";

    alert("Não foi possível alterar a foto da Gerência.");
  } finally {
    if (botao) botao.disabled = false;
    if (input) input.value = "";
  }
}

function configurarUploadFotoGerencia() {
  const botao = $("btnAlterarFotoGerencia");
  const input = $("inputFotoGerencia");

  botao?.addEventListener("click", () => {
    if (!exigirGerencia()) return;
    input?.click();
  });

  input?.addEventListener("change", () => {
    enviarFotoGerencia(input.files?.[0]);
  });

  atualizarFotoGerenciaInterface();
}


function atualizarInterfaceGerencia() {
  document.body.classList.toggle("gerencia-logada", gerenciaAutorizada);

  if ($("btnLoginGerencia")) $("btnLoginGerencia").hidden = gerenciaAutorizada;
  if ($("btnSairGerencia")) $("btnSairGerencia").hidden = !gerenciaAutorizada;

  if ($("usuarioNome")) {
    $("usuarioNome").textContent = gerenciaAutorizada
      ? "Gerência 5GNETT"
      : "Equipe 5GNETT";
  }

  if ($("usuarioPerfil")) {
    $("usuarioPerfil").textContent = gerenciaAutorizada
      ? "Acesso administrativo"
      : "Suporte Técnico";
  }

  renderizarTabela();
  atualizarControlesFotoEquipe();
  atualizarFotoGerenciaInterface();
}

async function validarGerencia(token, userId) {
  if (!token || !userId || String(userId) !== GERENCIA_UID) return false;

  const resposta = await fetch(
    `${SUPABASE_URL}/rest/v1/gerencia?user_id=eq.${encodeURIComponent(userId)}&select=user_id`,
    { headers: headersAuth(token) }
  );

  if (!resposta.ok) return false;

  const dados = await resposta.json();

  return Array.isArray(dados) &&
    dados.some(item => String(item.user_id) === String(userId));
}

async function loginGerencia(email, senha) {
  const resposta = await fetch(
    `${SUPABASE_URL}/auth/v1/token?grant_type=password`,
    {
      method: "POST",
      headers: headersAuth(),
      body: JSON.stringify({
        email,
        password: senha
      })
    }
  );

  const dados = await resposta.json();

  if (!resposta.ok) {
    throw new Error(
      dados?.msg ||
      dados?.error_description ||
      "E-mail ou senha inválidos."
    );
  }

  const autorizado = await validarGerencia(
    dados.access_token,
    dados.user?.id
  );

  if (!autorizado) {
    throw new Error("Esta conta não possui acesso à Gerência.");
  }

  sessaoGerencia = dados;
  gerenciaAutorizada = true;

  localStorage.setItem(
    AUTH_STORAGE_KEY,
    JSON.stringify(dados)
  );

  atualizarInterfaceGerencia();
  await carregarHistoricoPontosEquipe(true);

  return true;
}

async function restaurarSessaoGerencia() {
  try {
    const salva = JSON.parse(
      localStorage.getItem(AUTH_STORAGE_KEY) || "null"
    );

    if (!salva?.access_token || !salva?.user?.id) return;

    const resposta = await fetch(
      `${SUPABASE_URL}/auth/v1/user`,
      {
        headers: headersAuth(salva.access_token)
      }
    );

    if (!resposta.ok) {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      return;
    }

    const usuario = await resposta.json();

    const autorizado = await validarGerencia(
      salva.access_token,
      usuario.id
    );

    if (autorizado) {
      sessaoGerencia = salva;
      gerenciaAutorizada = true;
    } else {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    }
  } catch {
    localStorage.removeItem(AUTH_STORAGE_KEY);
  }

  atualizarInterfaceGerencia();
}

async function sairGerencia() {
  const token = sessaoGerencia?.access_token;

  try {
    if (token) {
      await fetch(
        `${SUPABASE_URL}/auth/v1/logout`,
        {
          method: "POST",
          headers: headersAuth(token)
        }
      );
    }
  } catch (erro) {
    console.warn(
      "Não foi possível encerrar a sessão no servidor:",
      erro
    );
  }

  sessaoGerencia = null;
  gerenciaAutorizada = false;

  localStorage.removeItem(AUTH_STORAGE_KEY);

  atualizarInterfaceGerencia();
  mostrarPagina("inicio");
}

function exigirGerencia() {
  if (gerenciaAutorizada) return true;

  abrirLoginGerencia();
  return false;
}

function hojeISO() {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: FUSO_HORARIO_BRASILIA,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const data = Object.fromEntries(
    partes.map(({ type, value }) => [type, value])
  );

  return `${data.year}-${data.month}-${data.day}`;
}

function formatarData(data) {
  if (!data) return "";

  const [a, m, d] = data.split("-");

  return `${d}/${m}/${a}`;
}

function obterCompetenciaBrasilia(dataHora) {
  if (!dataHora) return "";

  const instante = new Date(dataHora);
  if (Number.isNaN(instante.getTime())) return "";

  const partes = FORMATADOR_COMPETENCIA_BRASILIA.formatToParts(instante);
  const ano = partes.find(parte => parte.type === "year")?.value;
  const mes = partes.find(parte => parte.type === "month")?.value;

  return ano && mes ? `${ano}-${mes}` : "";
}

function formatarHorarioBrasilia(dataHora) {
  if (!dataHora) return "";

  const data = new Date(dataHora);
  if (Number.isNaN(data.getTime())) return "";

  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: FUSO_HORARIO_BRASILIA,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).format(data);
}

function escaparHTML(v = "") {
  return String(v)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function migrarDadosAntigos() {
  if (atendimentos.length) return;

  const antigos = JSON.parse(
    localStorage.getItem(LEGACY_KEY) || "[]"
  );

  if (!Array.isArray(antigos) || !antigos.length) return;

  atendimentos = antigos.map(a => ({
    ...a,
    atendente: a.atendente || "Guilherme",
    canal: a.canal || "Chatmix",
    relato: a.relato || ""
  }));

  salvarBackupLocal();
}

function atualizarCamposCanal() {
  const canal = $("canal").value;
  const grupoLink = $("grupoLink");
  const grupoRelato = $("grupoRelato");
  const labelRelato = grupoRelato?.querySelector("label");
  const textareaRelato = $("relato");
  const ajudaRelato = grupoRelato?.querySelector("small");

  if (canal === "Ligação") {
    grupoLink.style.display = "none";
    grupoRelato.classList.add("ativo");

    $("protocoloAtendimento").required = false;
    $("relato").required = true;

    if (labelRelato) {
      labelRelato.textContent = "Relato da ligação *";
    }

    if (textareaRelato) {
      textareaRelato.placeholder =
        "Descreva o que o cliente informou durante a chamada...";
    }

    if (ajudaRelato) {
      ajudaRelato.textContent =
        "Registre aqui as principais informações passadas pelo cliente durante a ligação.";
    }
  } else {
    grupoLink.style.display = "flex";
    grupoRelato.classList.add("ativo");

    $("protocoloAtendimento").required = true;
    $("relato").required = true;

    if (labelRelato) {
      labelRelato.textContent = "Relato do atendimento *";
    }

    if (textareaRelato) {
      textareaRelato.placeholder =
        "Descreva o que foi tratado com o cliente durante o atendimento no ChatISP...";
    }

    if (ajudaRelato) {
      ajudaRelato.textContent =
        "Registre aqui as principais informações tratadas com o cliente no ChatISP.";
    }
  }
}

function abrirModal(item = null) {
  modal.classList.add("ativo");

  if (item) {
    editandoId = item.id;

    $("data").value = item.data || hojeISO();
    $("atendente").value = item.atendente || "";
    $("codigo").value = item.codigo || "";
    $("cidade").value = item.cidade || "";
    $("nome").value = item.nome || "";
    $("canal").value = item.canal || "Chatmix";
    $("teveOS").value =
      item.teve_os === true
        ? "true"
        : item.teve_os === false
          ? "false"
          : "";
    $("protocoloAtendimento").value = item.link || "";
    $("relato").value = item.relato || "";

    modal.querySelector(".modal-header h2").textContent =
      "Editar Atendimento";
  } else {
    editandoId = null;

    form.reset();

    $("data").value = hojeISO();
    $("canal").value = "Chatmix";
    $("teveOS").value = "";

    modal.querySelector(".modal-header h2").textContent =
      "Novo Atendimento";
  }

  sincronizarServico(item?.servico || "");
  atualizarResolutividadePorOS();
  atualizarCamposCanal();
}

function sincronizarServico(valor) {
  const select = $("servico");
  select.value = valor;
  select.dispatchEvent(new Event("change", { bubbles: true }));

  const erro = $("servicoErro");
  if (erro) erro.hidden = true;
  modal.querySelector(".servico-combobox-trigger")
    ?.removeAttribute("aria-invalid");
}

function atualizarResolutividadePorOS() {
  const teveOS = $("teveOS").value;
  $("resolutividade").value =
    teveOS === "true"
      ? "Resolvido parcialmente"
      : teveOS === "false"
        ? "Resolvido internamente"
        : "";
}

function atendimentoResolvido(item) {
  return [
    "Resolvido",
    "Resolvido internamente"
  ].includes(item.resolutividade);
}

function fecharModal() {
  modal.classList.remove("ativo");
  editandoId = null;
  form.reset();
  sincronizarServico("");
}

function obterFiltrados() {
  const pesquisa = $("pesquisa").value.trim().toLowerCase();
  const dataInicial = $("dataInicial").value;
  const dataFinal = $("dataFinal").value;
  const atendente = $("filtroAtendente").value;
  const canal = $("filtroCanal").value;
  const resolutividade = $("filtroResolutividade").value;
  const teveOS = $("filtroOS").value;

  const base =
    atendimentosAnaliticos.length || !atendimentos.length
      ? atendimentosAnaliticos
      : atendimentos;

  return base.filter(item => {
    const texto =
      `${item.codigo} ${item.nome} ${item.cidade} ${item.atendente} ${item.servico} ${item.relato || ""}`
        .toLowerCase();

    if (pesquisa && !texto.includes(pesquisa)) return false;
    if (dataInicial && item.data < dataInicial) return false;
    if (dataFinal && item.data > dataFinal) return false;
    if (atendente && item.atendente !== atendente) return false;
    if (canal && item.canal !== canal) return false;
    if (resolutividade && item.resolutividade !== resolutividade) return false;
    if (teveOS && String(item.teve_os) !== teveOS) return false;

    return true;
  });
}

function atualizarCards() {
  const base =
    atendimentosAnaliticos.length || !atendimentos.length
      ? atendimentosAnaliticos
      : atendimentos;

  const total = base.length;

  const resolvidos = base.filter(
    atendimentoResolvido
  ).length;

  const naoResolvidos = total - resolvidos;
  const resumoOS = base.reduce((resumo, item) => {
    resumo.total += 1;

    if (item.teve_os === true) {
      resumo.comOS += 1;
    } else if (item.teve_os === false) {
      resumo.semOS += 1;
    } else {
      resumo.semInformacaoOS += 1;
    }

    const pontuavel = atendimentoPodePontuar(item);
    if (pontuavel && item.classificacao) {
      resumo.avaliados += 1;
    } else if (pontuavel) {
      resumo.pendentes += 1;
    }

    const atendente = String(item.atendente || "").trim();
    if (atendente) {
      if (!resumo.porAtendente[atendente]) {
        resumo.porAtendente[atendente] = {
          total: 0,
          comOS: 0,
          semOS: 0,
          semInformacaoOS: 0,
          avaliados: 0,
          pendentes: 0
        };
      }

      const equipe = resumo.porAtendente[atendente];
      equipe.total += 1;
      if (item.teve_os === true) equipe.comOS += 1;
      else if (item.teve_os === false) equipe.semOS += 1;
      else equipe.semInformacaoOS += 1;
      if (pontuavel && item.classificacao) equipe.avaliados += 1;
      else if (pontuavel) equipe.pendentes += 1;
    }

    return resumo;
  }, {
    total: 0,
    comOS: 0,
    semOS: 0,
    semInformacaoOS: 0,
    avaliados: 0,
    pendentes: 0,
    porAtendente: {}
  });

  const taxa = total
    ? Math.round((resolvidos / total) * 100)
    : 0;

  $("totalAtendimentos").textContent = total;
  $("totalResolvidos").textContent = resolvidos;
  $("totalNaoResolvidos").textContent = naoResolvidos;
  $("taxaResolutividade").textContent = `${taxa}%`;

  $("atendimentosComOS").textContent = resumoOS.comOS;
  $("atendimentosSemOS").textContent = resumoOS.semOS;
  $("atendimentosAvaliados").textContent = resumoOS.avaliados;
  $("atendimentosPendentesAvaliacao").textContent =
    resumoOS.pendentes;
  $("atendimentosSemInfoOS").textContent =
    resumoOS.semInformacaoOS
      ? `${resumoOS.semInformacaoOS} sem informação de OS`
      : "Todos os registros têm informação de OS";

  const equipeFixa = ["Guilherme", "Ronald", "Ivo", "Juarez"];
  const nomesEquipe = [
    ...new Set([
      ...equipeFixa,
      ...Object.keys(resumoOS.porAtendente)
    ])
  ].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const formatarLinhaEquipe = (nome, dadosEquipe) => `
    <tr>
      <th scope="row">${escaparHTML(nome)}</th>
      <td>${dadosEquipe.total}</td>
      <td>${dadosEquipe.comOS}</td>
      <td>${dadosEquipe.semOS}</td>
      <td>${dadosEquipe.semInformacaoOS}</td>
      <td>${dadosEquipe.avaliados}</td>
      <td>${dadosEquipe.pendentes}</td>
    </tr>`;

  $("resumoEquipeAtendimentos").innerHTML = nomesEquipe
    .map(nome => formatarLinhaEquipe(
      nome,
      resumoOS.porAtendente[nome] || {
        total: 0,
        comOS: 0,
        semOS: 0,
        semInformacaoOS: 0,
        avaliados: 0,
        pendentes: 0
      }
    ))
    .join("");
  $("resumoEquipeTotal").innerHTML =
    formatarLinhaEquipe("Total da equipe", resumoOS);
}

const REGRAS_PONTUACAO = {
  Simples: 3,
  Normal: 4,
  Complexo: 5,
  Excelente: 6
};

const REGRAS_PENALIZACAO = {
  "": 0,
  Leve: -2,
  Grave: -5
};

function pontosLiquidos(item) {
  return pontosDoAtendimento(item) +
    penalizacaoDoAtendimento(item);
}

function atendimentoPodePontuar(item) {
  return item?.resolutividade === "Resolvido internamente";
}

function pontosDoAtendimento(item) {
  return atendimentoPodePontuar(item)
    ? Number(item.pontos || 0)
    : 0;
}

function penalizacaoDoAtendimento(item) {
  return atendimentoPodePontuar(item)
    ? Number(item.penalizacao || 0)
    : 0;
}

function rotuloPontuacao(item) {
  if (!atendimentoPodePontuar(item)) {
    return item?.resolutividade === "Resolvido parcialmente"
      ? "Não pontuável • Resolvido parcialmente"
      : "Não pontuável";
  }

  const classificacao =
    item?.classificacao || "Sem classificação";

  const erro = item?.tipo_erro
    ? ` • Erro ${String(item.tipo_erro).toLowerCase()}`
    : "";

  return `${classificacao} • ${pontosLiquidos(item)} pts${erro}`;
}

let avaliacaoAtual = {
  id: null,
  classificacao: "",
  pontos: 0,
  tipoErro: "",
  penalizacao: 0
};

function atualizarResumoAvaliacao() {
  const total =
    Number(avaliacaoAtual.pontos || 0) +
    Number(avaliacaoAtual.penalizacao || 0);

  if ($("avaliacaoPontuacaoFinal")) {
    $("avaliacaoPontuacaoFinal").textContent =
      avaliacaoAtual.classificacao
        ? `${total} pts`
        : "— pts";
  }

  document.querySelectorAll(".avaliacao-opcao").forEach(botao => {
    botao.classList.toggle(
      "ativa",
      botao.dataset.classificacao === avaliacaoAtual.classificacao
    );
  });

  document.querySelectorAll(".avaliacao-penalizacao").forEach(botao => {
    botao.classList.toggle(
      "ativa",
      (botao.dataset.erro || "") === avaliacaoAtual.tipoErro
    );
  });
}

function fecharAvaliacao() {
  $("modalAvaliacao")?.classList.remove("ativo");

  avaliacaoAtual = {
    id: null,
    classificacao: "",
    pontos: 0,
    tipoErro: "",
    penalizacao: 0
  };
}

function pontuarAtendimento(id) {
  if (!exigirGerencia()) return;

  const item = [...atendimentos, ...atendimentosAnaliticos, ...atendimentosPagina].find(
    a => String(a.id) === String(id)
  );

  if (!item || !$("modalAvaliacao")) return;
  if (!atendimentoPodePontuar(item)) {
    alert(
      "Somente atendimentos resolvidos internamente podem receber avaliação."
    );
    return;
  }

  avaliacaoAtual = {
    id: item.id,
    classificacao: item.classificacao || "",
    pontos: Number(item.pontos || 0),
    tipoErro: item.tipo_erro || "",
    penalizacao: Number(item.penalizacao || 0)
  };

  $("avaliacaoAtendimentoId").value = item.id;
  $("avaliacaoCliente").textContent = item.nome || "—";
  $("avaliacaoAtendente").textContent = item.atendente || "—";
  $("avaliacaoCodigo").textContent = item.codigo || "—";

  atualizarResumoAvaliacao();
  $("modalAvaliacao").classList.add("ativo");
}

async function salvarAvaliacaoAtendimento() {
  if (!exigirGerencia()) return;
  if (!avaliacaoAtual.id) return;

  const item = [
    ...atendimentos,
    ...atendimentosAnaliticos,
    ...atendimentosPagina
  ].find(a => String(a.id) === String(avaliacaoAtual.id));

  if (!item || !atendimentoPodePontuar(item)) {
    fecharAvaliacao();
    alert(
      "A avaliação foi cancelada. Somente atendimentos resolvidos internamente podem receber pontos."
    );
    return;
  }

  if (!avaliacaoAtual.classificacao) {
    alert("Selecione a classificação do atendimento.");
    return;
  }

  const botao = $("salvarAvaliacao");

  if (botao) {
    botao.disabled = true;
    botao.textContent = "Salvando...";
  }

  const registro = {
    classificacao: avaliacaoAtual.classificacao,
    pontos:
      REGRAS_PONTUACAO[avaliacaoAtual.classificacao] || 0,
    penalizacao:
      REGRAS_PENALIZACAO[avaliacaoAtual.tipoErro] || 0,
    tipo_erro: avaliacaoAtual.tipoErro || null
  };

  try {
    const atualizado =
      await atualizarAtendimentoOnline(
        avaliacaoAtual.id,
        registro
      );

    atendimentos = atendimentos.map(a =>
      String(a.id) === String(avaliacaoAtual.id)
        ? atualizado
        : a
    );

    atendimentosAnaliticos = atendimentosAnaliticos.map(a =>
      String(a.id) === String(avaliacaoAtual.id)
        ? atualizado
        : a
    );

    if (atendimentosSelecionados.has(String(avaliacaoAtual.id))) {
      atendimentosSelecionados.set(
        String(avaliacaoAtual.id),
        atualizado
      );
    }

    salvarBackupLocal();
    fecharAvaliacao();
    atualizarTela();
    atualizarRelatorios();
    atualizarBonificacao();
    atualizarPainelEquipe();
    await carregarPaginaAtendimentosServidor();
  } catch (erro) {
    console.error(
      "Erro ao salvar avaliação:",
      erro
    );

    alert(
      "Não foi possível salvar a avaliação no banco online."
    );
  } finally {
    if (botao) {
      botao.disabled = false;
      botao.textContent = "Salvar avaliação";
    }
  }
}

function renderizarTabela() {
  const usandoServidor =
    paginacaoServidorAtiva &&
    !filtrosTabelaAtivos();

  const lista =
    usandoServidor
      ? atendimentosPagina
      : obterFiltrados();

  const totalItens =
    usandoServidor
      ? totalAtendimentosServidor
      : lista.length;

  $("contadorRegistros").textContent =
    `Total de ${totalItens} ${totalItens === 1 ? "registro" : "registros"}`;

  const totalPaginas =
    totalPaginasAtendimentos(totalItens);

  if (paginaAtendimentosAtual > totalPaginas) {
    paginaAtendimentosAtual = totalPaginas;
  }

  const inicio =
    (paginaAtendimentosAtual - 1) *
    itensPorPaginaAtendimentos;

  const listaPagina =
    usandoServidor
      ? lista
      : lista.slice(
          inicio,
          inicio + itensPorPaginaAtendimentos
        );
  atendimentosVisiveisPagina = listaPagina;

  if (!totalItens) {
    tabela.innerHTML = `
      <tr>
        <td colspan="13" style="text-align:center;padding:36px;color:#91a4b7">
          Nenhum atendimento encontrado.
        </td>
      </tr>`;
    atualizarControlesSelecaoAtendimentos();
    renderizarPaginacaoAtendimentos(0);
    return;
  }

  tabela.innerHTML = listaPagina.map((item, i) => {
    const idAtendimento =
      item.id === null || item.id === undefined
        ? ""
        : String(item.id);
    const resolvido =
      atendimentoResolvido(item);

    const canal = item.canal || "Chatmix";

    let conversa = "";

    if (canal === "Ligação") {
      conversa = `
        <button class="btn-relato" type="button"
          onclick="verRelato('${item.id}')">
          📞 Ver relato
        </button>`;
    } else {
      const protocolo = item.link
        ? `<span class="protocolo-atendimento">${escaparHTML(item.link)}</span>`
        : `<span style="color:#71879a">Sem protocolo</span>`;

      const botaoRelato = item.relato
        ? `<button class="btn-relato" type="button"
             onclick="verRelato('${item.id}')">
             💬 Ver relato
           </button>`
        : "";

      conversa =
        `${protocolo}${botaoRelato}`;
    }

    const pontuavel = atendimentoPodePontuar(item);
    const pontuacaoJaAtribuida =
      pontuavel &&
      Boolean(item.classificacao) &&
      Number(item.pontos || 0) > 0;
    const ordemServico =
      item.teve_os === true
        ? "Sim"
        : item.teve_os === false
          ? "Não"
          : "—";

    return `
      <tr class="${pontuacaoJaAtribuida ? "atendimento-pontuado" : ""}">
        <td>
          <div class="celula-selecao-atendimento">
            <input
              class="checkbox-selecao-atendimento"
              type="checkbox"
              data-id-atendimento="${escaparHTML(idAtendimento)}"
              aria-label="Selecionar atendimento ${inicio + i + 1}"
              ${!idAtendimento ? "disabled" : ""}
              ${atendimentosSelecionados.has(idAtendimento) ? "checked" : ""}
            />
            <span>${inicio + i + 1}</span>
          </div>
        </td>
        <td>
          ${formatarData(item.data)}
          ${item.created_at
            ? `<small class="horario-atendimento">Brasília: ${escaparHTML(formatarHorarioBrasilia(item.created_at))}</small>`
            : ""}
        </td>
        <td>${escaparHTML(item.codigo)}</td>
        <td>${escaparHTML(item.nome)}</td>
        <td>
          <strong>${escaparHTML(item.atendente || "-")}</strong>
        </td>
        <td>${escaparHTML(item.cidade)}</td>
        <td>
          <span class="${
            canal === "Ligação"
              ? "canal-ligacao"
              : "canal-chatmix"
          }">
            ${
              canal === "Ligação"
                ? "📞 Ligação"
                : "💬 ChatISP"
            }
          </span>
        </td>
        <td>${escaparHTML(item.servico)}</td>
        <td>${ordemServico}</td>
        <td>
          <span class="${
            resolvido
              ? "status-resolvido"
              : "status-nao-resolvido"
          }">
            ${escaparHTML(item.resolutividade)}
          </span>
        </td>
        <td>
          ${
            !pontuavel
              ? `<span class="pontuacao-nao-aplicavel"
                   title="Somente atendimentos resolvidos internamente recebem pontos">
                  Não pontuável
                </span>`
              : gerenciaAutorizada
              ? `<button class="acao-pontuar" type="button"
                  onclick="pontuarAtendimento('${item.id}')"
                  title="Classificar pontuação">
                  ${pontuacaoJaAtribuida ? "✓ " : "⭐ "}${escaparHTML(rotuloPontuacao(item))}
                </button>`
              : `<span class="pontuacao-leitura ${pontuacaoJaAtribuida ? "pontuacao-ja-dada" : ""}">
                  ${pontuacaoJaAtribuida ? "✓ " : "⭐ "}${escaparHTML(rotuloPontuacao(item))}
                </span>`
          }
        </td>
        <td>${conversa}</td>
        <td>
          <button class="acao-editar" type="button"
            onclick="editarAtendimento('${item.id}')"
            title="Editar">
            ✎
          </button>

          <button class="acao-excluir" type="button"
            onclick="excluirAtendimento('${item.id}')"
            title="${gerenciaAutorizada ? "Excluir" : "Excluir (requer acesso à Gerência)"}">
            ×
          </button>
        </td>
      </tr>`;
  }).join("");

  atualizarControlesSelecaoAtendimentos();
  renderizarPaginacaoAtendimentos(totalItens);
}

function renderizarPaginacaoAtendimentos(totalItens) {
  const container = $("paginacaoAtendimentos");
  if (!container) return;

  const totalPaginas = totalPaginasAtendimentos(totalItens);
  const pagina = Math.min(paginaAtendimentosAtual, totalPaginas);
  const inicio = totalItens ? ((pagina - 1) * itensPorPaginaAtendimentos) + 1 : 0;
  const fim = Math.min(pagina * itensPorPaginaAtendimentos, totalItens);
  const opcoes = [3, 5, 10, 15, 20, 50, 100, 150, 200, 400, 600];

  container.innerHTML = `
    <div class="paginacao-hubsoft">
      <div class="paginacao-hubsoft-esquerda">
        <span class="paginacao-hubsoft-label">Itens por página</span>
        <select class="paginacao-hubsoft-select"
          onchange="alterarItensPorPaginaAtendimentos(this.value)">
          ${opcoes.map(valor => `
            <option value="${valor}" ${valor === itensPorPaginaAtendimentos ? "selected" : ""}>
              Exibir ${valor} itens por página
            </option>`).join("")}
        </select>
        <span class="paginacao-hubsoft-resumo">${inicio}-${fim} de ${totalItens}</span>
      </div>

      <div class="paginacao-hubsoft-direita">
        <span class="paginacao-hubsoft-pagina">Página: ${pagina} de ${totalPaginas}</span>
        <button type="button" class="paginacao-hubsoft-btn"
          onclick="irParaPaginaAtendimentos(1)" ${pagina <= 1 ? "disabled" : ""}>«</button>
        <button type="button" class="paginacao-hubsoft-btn"
          onclick="irParaPaginaAtendimentos(${pagina - 1})" ${pagina <= 1 ? "disabled" : ""}>‹</button>
        <button type="button" class="paginacao-hubsoft-btn paginacao-hubsoft-btn-ativo">${pagina}</button>
        <button type="button" class="paginacao-hubsoft-btn"
          onclick="irParaPaginaAtendimentos(${pagina + 1})" ${pagina >= totalPaginas ? "disabled" : ""}>›</button>
        <button type="button" class="paginacao-hubsoft-btn"
          onclick="irParaPaginaAtendimentos(${totalPaginas})" ${pagina >= totalPaginas ? "disabled" : ""}>»</button>
      </div>
    </div>`;
}

function atualizarTela() {
  atualizarCards();
  renderizarTabela();
}

function editarAtendimento(id) {
  const item = [...atendimentos, ...atendimentosAnaliticos, ...atendimentosPagina].find(
    a => String(a.id) === String(id)
  );

  if (!item) {
    alert("Não foi possível localizar este atendimento para edição. Atualize a lista e tente novamente.");
    return;
  }

  abrirModal(item);
}

function removerAtendimentosExcluidos(ids) {
  const idsRemovidos = new Set(ids.map(String));
  const manterRegistros = lista =>
    lista.filter(item => !idsRemovidos.has(String(item.id)));

  atendimentos = manterRegistros(atendimentos);
  atendimentosAnaliticos = manterRegistros(atendimentosAnaliticos);
  atendimentosPagina = manterRegistros(atendimentosPagina);
  idsRemovidos.forEach(id => atendimentosSelecionados.delete(id));
}

async function excluirAtendimento(id) {
  if (!exigirGerencia()) return;

  const item = [...atendimentos, ...atendimentosAnaliticos, ...atendimentosPagina].find(
    a => String(a.id) === String(id)
  );

  if (!item) {
    alert("Não foi possível localizar este atendimento para exclusão. Atualize a lista e tente novamente.");
    return;
  }

  if (!confirm(`Deseja excluir o atendimento de ${item.nome}?`)) {
    return;
  }

  try {
    await excluirAtendimentoOnline(id);

    removerAtendimentosExcluidos([id]);

    salvarBackupLocal();
    atualizarTela();
    atualizarRelatorios();
    atualizarBonificacao();
    atualizarPainelEquipe();
    await carregarPaginaAtendimentosServidor();
  } catch (erro) {
    console.error(
      "Erro ao excluir atendimento:",
      erro
    );

    alert(
      `Não foi possível excluir o atendimento do banco online. ${erro.message}`
    );
  }
}

async function excluirAtendimentosSelecionados() {
  if (!exigirGerencia()) return;

  const registros = [...atendimentosSelecionados.values()];
  if (!registros.length) return;

  if (!bancoOnline) {
    alert("Conecte-se ao banco online antes de excluir atendimentos.");
    return;
  }

  const ids = registros.map(item => item.id);
  if (ids.some(id => id === null || id === undefined)) {
    alert("Há atendimentos selecionados sem identificador. Nada foi excluído.");
    return;
  }

  if (new Set(ids.map(String)).size !== ids.length) {
    alert("A seleção contém identificadores repetidos. Nada foi excluído.");
    return;
  }

  const confirmacaoExclusao = ids.length === 1
    ? "Deseja excluir permanentemente o atendimento selecionado?"
    : `Deseja excluir permanentemente os ${ids.length} atendimentos selecionados?`;
  if (!confirm(
    `${confirmacaoExclusao} Os pontos e penalizações existentes serão preservados no histórico.`
  )) {
    return;
  }

  const botao = $("btnExcluirAtendimentosSelecionados");
  if (botao) {
    botao.disabled = true;
    botao.textContent = "Excluindo...";
  }

  let exclusaoConcluida = false;
  try {
    const registrosComPontos = registros.filter(item =>
      pontosDoAtendimento(item) !== 0 ||
      penalizacaoDoAtendimento(item) !== 0
    );

    await arquivarPontosAtendimentosOnline(registrosComPontos);
    await excluirAtendimentosOnline(ids);
    exclusaoConcluida = true;
    removerAtendimentosExcluidos(ids);
    salvarBackupLocal();
    atualizarTela();
    atualizarRelatorios();
    atualizarBonificacao();
    atualizarPainelEquipe();
    await carregarPaginaAtendimentosServidor();
  } catch (erro) {
    console.error(
      "Erro ao excluir atendimentos selecionados:",
      erro
    );

    const idsExcluidos = Array.isArray(erro.registrosExcluidos)
      ? erro.registrosExcluidos.map(item => item.id)
      : [];
    if (idsExcluidos.length) {
      removerAtendimentosExcluidos(idsExcluidos);
      salvarBackupLocal();
      atualizarTela();
      atualizarRelatorios();
      atualizarBonificacao();
      atualizarPainelEquipe();
    }

    let sincronizado = true;
    try {
      await carregarAtendimentosOnline();
    } catch (erroSincronizacao) {
      sincronizado = false;
      console.error(
        "Não foi possível sincronizar após excluir atendimentos selecionados:",
        erroSincronizacao
      );
    }

    const resumoExclusao = exclusaoConcluida
      ? `${ids.length} ${ids.length === 1 ? "atendimento foi" : "atendimentos foram"} excluídos, mas ocorreu um erro ao atualizar a tela. `
      : `Não foi possível concluir a exclusão dos atendimentos selecionados. ` +
        (idsExcluidos.length
          ? `${idsExcluidos.length} ${idsExcluidos.length === 1 ? "atendimento foi" : "atendimentos foram"} excluídos antes do erro. `
          : "Nenhum foi confirmado como excluído. ");
    const mensagem =
      resumoExclusao +
      (sincronizado
        ? "A lista foi atualizada com o estado atual do banco. "
        : "Atualize a página para conferir o estado atual dos registros. ") +
      erro.message;
    alert(mensagem);
  } finally {
    if (botao) {
      botao.disabled = false;
      botao.textContent = "Excluir selecionados";
    }
  }
}

function obterIntervaloMes(competencia) {
  const correspondencia = /^(\d{4})-(\d{2})$/.exec(competencia);
  if (!correspondencia) return null;

  const ano = Number(correspondencia[1]);
  const mes = Number(correspondencia[2]);
  if (!ano || mes < 1 || mes > 12) return null;

  const ultimoDia = new Date(ano, mes, 0).getDate();
  const inicio = `${ano}-${String(mes).padStart(2, "0")}-01`;
  const fim = `${ano}-${String(mes).padStart(2, "0")}-${String(ultimoDia).padStart(2, "0")}`;

  return { inicio, fim };
}

function formatarCompetenciaMes(competencia) {
  const intervalo = obterIntervaloMes(competencia);
  if (!intervalo) return "";

  return new Date(`${intervalo.inicio}T12:00:00`).toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric"
  });
}

function criarPdfAtendimentosAvaliados(registros, competencia, intervalo) {
  const doc = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: "a4"
  });
  const totalPontos = registros.reduce(
    (total, item) => total + pontosDoAtendimento(item),
    0
  );
  const nomeCompetencia = new Date(
    `${intervalo.inicio}T12:00:00`
  ).toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric"
  });

  doc.setFillColor(7, 17, 27);
  doc.rect(0, 0, 297, 32, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text("5GNETT — ATENDIMENTOS AVALIADOS", 14, 14);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(185, 201, 216);
  doc.text("Central de Atendimento • Relatório mensal", 14, 22);

  doc.setTextColor(25, 35, 45);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text(
    nomeCompetencia.charAt(0).toLocaleUpperCase("pt-BR") +
      nomeCompetencia.slice(1),
    14,
    43
  );
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(90, 102, 115);
  doc.text(`Período: ${formatarData(intervalo.inicio)} a ${formatarData(intervalo.fim)}`, 14, 50);
  doc.text(`Atendimentos avaliados: ${registros.length}`, 105, 50);
  doc.text(`Pontos atribuídos: ${totalPontos}`, 205, 50);

  const linhas = registros.map(item => [
    formatarData(item.data),
    String(item.codigo || ""),
    String(item.nome || ""),
    String(item.atendente || ""),
    String(item.cidade || ""),
    String(item.servico || ""),
    String(item.classificacao || ""),
    String(Number(item.pontos || 0)),
    String(Number(item.penalizacao || 0)),
    item.teve_os === true
      ? "Sim"
      : item.teve_os === false
        ? "Não"
        : "Sem dado"
  ]);

  autoTable(doc, {
    startY: 57,
    head: [[
      "Data",
      "Código",
      "Cliente",
      "Atendente",
      "Cidade",
      "Serviço",
      "Avaliação",
      "Pontos",
      "Penalização",
      "OS"
    ]],
    body: linhas,
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 7.5,
      cellPadding: 2.4,
      textColor: [35, 45, 55],
      lineColor: [215, 222, 230],
      lineWidth: 0.2,
      overflow: "linebreak"
    },
    headStyles: {
      fillColor: [13, 35, 54],
      textColor: [255, 255, 255],
      fontStyle: "bold"
    },
    alternateRowStyles: {
      fillColor: [246, 248, 250]
    },
    columnStyles: {
      0: { cellWidth: 19 },
      1: { cellWidth: 20 },
      2: { cellWidth: 40 },
      3: { cellWidth: 25 },
      4: { cellWidth: 25 },
      5: { cellWidth: 43 },
      6: { cellWidth: 25 },
      7: { cellWidth: 15, halign: "center" },
      8: { cellWidth: 20, halign: "center" },
      9: { cellWidth: 15, halign: "center" }
    },
    margin: { left: 10, right: 10 }
  });

  return {
    doc,
    nomeArquivo: `5gnett-atendimentos-avaliados-${competencia}.pdf`
  };
}

async function processarLimpezaMensal({ gerarPdf }) {
  if (!exigirGerencia()) return;

  const status = $("statusLimpezaMensal");
  const botao = $(
    gerarPdf
      ? "btnGerarPdfExcluirAvaliados"
      : "btnExcluirTodosAtendimentosMes"
  );
  const competenciaInicio = gerarPdf
    ? $("mesPdfAtendimentos").value
    : $("mesInicioExcluirAtendimentos").value;
  const competenciaFim = gerarPdf
    ? competenciaInicio
    : $("mesFimExcluirAtendimentos").value;
  const intervalo = obterIntervaloMes(competenciaInicio);
  const intervaloFim = obterIntervaloMes(competenciaFim);

  if (!intervalo || !intervaloFim) {
    alert(
      gerarPdf
        ? "Selecione um mês válido para o PDF."
        : "Selecione o mês inicial e final do período."
    );
    return;
  }

  if (competenciaInicio > competenciaFim) {
    alert("O mês inicial não pode ser posterior ao mês final.");
    return;
  }

  if (!bancoOnline) {
    alert("Conecte-se ao banco online antes de excluir atendimentos.");
    return;
  }

  const base =
    atendimentosAnaliticos.length || !atendimentos.length
      ? atendimentosAnaliticos
      : atendimentos;
  const competenciaIncluida = valor =>
    valor >= competenciaInicio && valor <= competenciaFim;
  const registrosDataMes = base.filter(
    item => competenciaIncluida(String(item.data || "").slice(0, 7))
  );
  const registrosMes = base.filter(item =>
    competenciaIncluida(String(item.data || "").slice(0, 7)) ||
    competenciaIncluida(obterCompetenciaBrasilia(item.created_at))
  );
  const registrosAvaliados = registrosDataMes
    .filter(item =>
      atendimentoPodePontuar(item) &&
      item.classificacao
    )
    .sort((a, b) =>
      String(a.data).localeCompare(String(b.data)) ||
      String(a.nome || "").localeCompare(String(b.nome || ""), "pt-BR")
    );
  const registrosComPontos = registrosMes.filter(item =>
    pontosDoAtendimento(item) !== 0 ||
    penalizacaoDoAtendimento(item) !== 0
  );

  if (!registrosMes.length) {
    const mensagem =
      "Não há atendimentos com data ou cadastro nesse período para limpar.";
    if (status) status.textContent = mensagem;
    alert(mensagem);
    return;
  }

  const ids = registrosMes.map(item => item.id);
  if (ids.some(id => id === null || id === undefined)) {
    alert(
      gerarPdf
        ? "Há atendimentos do mês sem identificador no banco. Nenhum PDF foi gerado e nada foi excluído."
        : "Há atendimentos do período sem identificador no banco. Nada foi excluído."
    );
    return;
  }

  const idsUnicos = new Set(ids.map(String));
  if (idsUnicos.size !== ids.length) {
    alert(
      "A lista contém identificadores repetidos. Atualize os dados antes de continuar."
    );
    return;
  }

  let pdfGerado = false;
  let exclusaoIniciada = false;
  let exclusaoConcluida = false;
  if (botao) {
    botao.disabled = true;
    botao.textContent = gerarPdf && registrosAvaliados.length
      ? "Gerando PDF..."
      : "Preparando limpeza...";
  }

  try {
    if (gerarPdf && registrosAvaliados.length) {
      const { doc, nomeArquivo } = criarPdfAtendimentosAvaliados(
        registrosAvaliados,
        competenciaInicio,
        intervalo
      );
      doc.save(nomeArquivo);
      pdfGerado = true;
    }

    const registrosForaDoPdf =
      registrosMes.length - registrosAvaliados.length;
    const mesInicioReferencia = formatarCompetenciaMes(competenciaInicio);
    const mesFimReferencia = formatarCompetenciaMes(competenciaFim);
    const periodoReferencia =
      competenciaInicio === competenciaFim
        ? mesInicioReferencia
        : `${mesInicioReferencia} até ${mesFimReferencia}`;
    const avisoRegistrosForaDoPdf = registrosForaDoPdf
      ? ` Também serão removidos ${registrosForaDoPdf} atendimentos fora do PDF, ` +
        "inclusive os sem pontos, não avaliados ou parcialmente resolvidos."
      : " Todos os atendimentos do mês estão incluídos no PDF.";
    const escopoLimpeza =
      `todos os ${registrosMes.length} atendimentos do período ${periodoReferencia}. ` +
      "A seleção considera a data do atendimento ou o cadastro em Brasília.";
    const mensagemConfirmacao = !gerarPdf
      ? `Deseja excluir permanentemente ${escopoLimpeza} Essa ação inclui os atendimentos ` +
        "com ou sem pontos, não avaliados e parcialmente resolvidos."
      : pdfGerado
        ? `O PDF de ${registrosAvaliados.length} atendimentos avaliados foi gerado. ` +
          `Deseja excluir permanentemente ${escopoLimpeza}` +
          avisoRegistrosForaDoPdf
        : `Não há atendimentos avaliados para incluir no PDF. Deseja mesmo assim ` +
          `excluir permanentemente ${escopoLimpeza} Essa ação inclui os atendimentos ` +
          "com ou sem pontos, não avaliados e parcialmente resolvidos.";
    const confirmado = confirm(mensagemConfirmacao);

    if (!confirmado) {
      if (status) {
        status.textContent =
          gerarPdf && pdfGerado
            ? "PDF baixado. Os atendimentos do mês foram mantidos no sistema."
            : gerarPdf
              ? "Limpeza cancelada. Os atendimentos do mês foram mantidos no sistema."
              : "Limpeza cancelada. Os atendimentos do período foram mantidos no sistema.";
      }
      return;
    }

    if (botao) botao.textContent = "Excluindo atendimentos...";
    if (status) {
      status.textContent =
        gerarPdf && pdfGerado
          ? "PDF baixado. Excluindo todos os atendimentos do mês..."
          : gerarPdf
            ? "Excluindo todos os atendimentos do mês..."
            : "Excluindo todos os atendimentos do período...";
    }

    await arquivarPontosAtendimentosOnline(registrosComPontos);
    exclusaoIniciada = true;
    await excluirAtendimentosOnline(ids);
    exclusaoConcluida = true;
    removerAtendimentosExcluidos(ids);
    salvarBackupLocal();
    atualizarTela();
    atualizarRelatorios();
    atualizarBonificacao();
    atualizarPainelEquipe();
    await carregarPaginaAtendimentosServidor();

    if (status) {
      status.textContent =
        gerarPdf && pdfGerado
          ? `PDF baixado e ${registrosMes.length} atendimentos do mês excluídos. ` +
            `${registrosAvaliados.length} avaliados foram incluídos no PDF.`
          : gerarPdf
            ? `${registrosMes.length} atendimentos do mês excluídos. ` +
              "Nenhum PDF foi gerado porque não havia atendimentos avaliados."
              : `${registrosMes.length} atendimentos do período excluídos.`;
    }
  } catch (erro) {
    console.error(
      "Erro ao gerar PDF ou excluir atendimentos do mês:",
      erro
    );

    let sincronizado = true;
    try {
      await carregarAtendimentosOnline();
    } catch (erroSincronizacao) {
      sincronizado = false;
      console.error(
        "Não foi possível sincronizar a lista após a exclusão mensal:",
        erroSincronizacao
      );
    }

    const parcialmenteExcluidos =
      Array.isArray(erro.registrosExcluidos)
        ? erro.registrosExcluidos.length
        : 0;
    const mensagem = exclusaoConcluida
      ? `${ids.length} atendimentos do período foram excluídos, mas houve um erro ao atualizar a tela. `
      : gerarPdf && pdfGerado
        ? "O PDF foi gerado, mas a exclusão não foi concluída. "
        : exclusaoIniciada
          ? "A limpeza do período não foi concluída. "
          : gerarPdf && registrosAvaliados.length
            ? "Não foi possível gerar o PDF. Nenhum atendimento foi excluído. "
            : "Não foi possível preparar a limpeza. Nenhum atendimento foi excluído. ";
    const mensagemCompleta =
      mensagem +
      (parcialmenteExcluidos
        ? `O banco confirmou ${parcialmenteExcluidos} exclusões parciais. `
        : "") +
      (sincronizado
        ? "A lista foi atualizada com o estado atual do banco. "
        : "Atualize a página para conferir o estado atual dos registros. ") +
      erro.message;

    if (status) status.textContent = mensagemCompleta;
    alert(mensagemCompleta);
  } finally {
    if (botao) {
      botao.disabled = false;
      botao.textContent = gerarPdf
        ? "Gerar PDF e limpar mês"
        : "Excluir todos do período";
    }
  }
}

async function gerarPdfELimparMes() {
  await processarLimpezaMensal({ gerarPdf: true });
}

async function excluirTodosAtendimentosDoMes() {
  await processarLimpezaMensal({ gerarPdf: false });
}

function verRelato(id) {
  const item = atendimentos.find(
    a => String(a.id) === String(id)
  );

  if (!item) return;

  $("relatoIdentificacao").textContent =
    `${item.nome} • ${item.atendente} • ${formatarData(item.data)}`;

  const tituloRelato =
    $("modalRelato")?.querySelector(".modal-header h2");

  if (tituloRelato) {
    tituloRelato.textContent =
      item.canal === "Chatmix"
        ? "💬 Relato do Atendimento"
        : "📞 Relato da Ligação";
  }

  $("textoRelato").textContent =
    item.relato || "Nenhum relato registrado.";

  modalRelato.classList.add("ativo");
}

function fecharRelato() {
  modalRelato.classList.remove("ativo");
}

window.editarAtendimento = editarAtendimento;
window.excluirAtendimento = excluirAtendimento;
window.verRelato = verRelato;
window.pontuarAtendimento = pontuarAtendimento;

form.addEventListener("submit", async e => {
  e.preventDefault();

  const canal = $("canal").value;

  if (!$("servico").value) {
    const erro = $("servicoErro");
    const botaoServico = modal.querySelector(".servico-combobox-trigger");

    if (erro) erro.hidden = false;
    botaoServico?.setAttribute("aria-invalid", "true");
    botaoServico?.focus();
    return;
  }

  const teveOS = $("teveOS").value;
  if (!teveOS) {
    alert("Informe se o atendimento teve ordem de serviço.");
    $("teveOS").focus();
    return;
  }

  if (
    canal === "Chatmix" &&
    !$("protocoloAtendimento").value.trim()
  ) {
    alert("Informe o protocolo do atendimento no ChatISP.");
    $("protocoloAtendimento").focus();
    return;
  }

  if (!$("relato").value.trim()) {
    alert(
      canal === "Ligação"
        ? "Informe o que o cliente relatou durante a ligação."
        : "Informe o relato do atendimento realizado no ChatISP."
    );

    $("relato").focus();
    return;
  }

  const registro = {
    data: $("data").value,
    atendente: $("atendente").value,
    codigo: $("codigo").value.trim(),
    nome: $("nome").value.trim(),
    cidade: $("cidade").value.trim(),
    canal,
    servico: $("servico").value,
    resolutividade:
      teveOS === "true"
        ? "Resolvido parcialmente"
        : "Resolvido internamente",
    teve_os: teveOS === "true",
    link:
      canal === "Chatmix"
        ? $("protocoloAtendimento").value.trim()
        : "",
    relato: $("relato").value.trim()
  };

  if (
    editandoId !== null &&
    !atendimentoPodePontuar(registro)
  ) {
    registro.classificacao = null;
    registro.pontos = 0;
    registro.penalizacao = 0;
    registro.tipo_erro = null;
  }

  try {
    if (editandoId !== null) {
      const atualizado =
        await atualizarAtendimentoOnline(
          editandoId,
          registro
        );

      const atualizarLista = lista =>
        lista.some(a => String(a.id) === String(editandoId))
          ? lista.map(a =>
              String(a.id) === String(editandoId)
                ? atualizado
                : a
            )
          : [atualizado, ...lista];

      atendimentos = atualizarLista(atendimentos);
      atendimentosAnaliticos = atualizarLista(atendimentosAnaliticos);

      atendimentosPagina = atendimentosPagina.map(a =>
        String(a.id) === String(editandoId)
          ? atualizado
          : a
      );

      if (atendimentosSelecionados.has(String(editandoId))) {
        atendimentosSelecionados.set(
          String(editandoId),
          atualizado
        );
      }
    } else {
      const novo =
        await inserirAtendimentoOnline(registro);

      atendimentos.unshift(novo);
      atendimentosAnaliticos.unshift(novo);
    }

    salvarBackupLocal();
    fecharModal();
    atualizarTela();
    atualizarRelatorios();
    atualizarBonificacao();
    atualizarPainelEquipe();
    await carregarPaginaAtendimentosServidor();
  } catch (erro) {
    console.error(
      "Erro ao salvar atendimento:",
      erro
    );

    alert(
      "Não foi possível salvar o atendimento no banco online. Verifique a conexão e as políticas do Supabase."
    );
  }
});

$("canal").addEventListener(
  "change",
  atualizarCamposCanal
);

$("teveOS").addEventListener(
  "change",
  atualizarResolutividadePorOS
);


// ======================================================
// CORREÇÃO DOS BOTÕES DE NOVO ATENDIMENTO
// ======================================================

// Botão da página ATENDIMENTOS
if ($("btnNovoAtendimento")) {
  $("btnNovoAtendimento").addEventListener(
    "click",
    () => abrirModal()
  );
}

// Botão da página INÍCIO
if ($("btnNovoAtendimentoInicio")) {
  $("btnNovoAtendimentoInicio").addEventListener(
    "click",
    () => abrirModal()
  );
}

// Botão do menu lateral
if ($("menuNovoAtendimento")) {
  $("menuNovoAtendimento").addEventListener(
    "click",
    () => abrirModal()
  );
}


if ($("fecharModal")) {
  $("fecharModal").addEventListener(
    "click",
    fecharModal
  );
}

if ($("cancelarModal")) {
  $("cancelarModal").addEventListener(
    "click",
    fecharModal
  );
}

if ($("fecharModalRelato")) {
  $("fecharModalRelato").addEventListener(
    "click",
    fecharRelato
  );
}

if ($("okRelato")) {
  $("okRelato").addEventListener(
    "click",
    fecharRelato
  );
}

document.querySelectorAll(".avaliacao-opcao").forEach(botao => {
  botao.addEventListener("click", () => {
    const classificacao =
      botao.dataset.classificacao || "";

    avaliacaoAtual.classificacao =
      classificacao;

    avaliacaoAtual.pontos =
      REGRAS_PONTUACAO[classificacao] || 0;

    atualizarResumoAvaliacao();
  });
});

document.querySelectorAll(".avaliacao-penalizacao").forEach(botao => {
  botao.addEventListener("click", () => {
    avaliacaoAtual.tipoErro =
      botao.dataset.erro || "";

    avaliacaoAtual.penalizacao =
      Number(botao.dataset.penalizacao || 0);

    atualizarResumoAvaliacao();
  });
});

if ($("fecharModalAvaliacao")) {
  $("fecharModalAvaliacao").addEventListener(
    "click",
    fecharAvaliacao
  );
}

if ($("cancelarAvaliacao")) {
  $("cancelarAvaliacao").addEventListener(
    "click",
    fecharAvaliacao
  );
}

if ($("salvarAvaliacao")) {
  $("salvarAvaliacao").addEventListener(
    "click",
    salvarAvaliacaoAtendimento
  );
}

if ($("modalAvaliacao")) {
  $("modalAvaliacao").addEventListener("click", e => {
    if (e.target === $("modalAvaliacao")) {
      fecharAvaliacao();
    }
  });
}

modal.addEventListener("click", e => {
  if (e.target === modal) {
    fecharModal();
  }
});

modalRelato.addEventListener("click", e => {
  if (e.target === modalRelato) {
    fecharRelato();
  }
});

document.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    if (modal.classList.contains("ativo")) {
      fecharModal();
    }

    if (modalRelato.classList.contains("ativo")) {
      fecharRelato();
    }

    if (
      $("modalLoginGerencia")?.classList.contains("ativo")
    ) {
      fecharLoginGerencia();
    }

    if (
      $("modalAvaliacao")?.classList.contains("ativo")
    ) {
      fecharAvaliacao();
    }

    if (
      $("modalPreviaFechamento")?.classList.contains("ativo")
    ) {
      fecharPreviaFechamento();
    }

    if (
      $("modalHistoricoFechamentos")?.classList.contains("ativo")
    ) {
      fecharHistoricoFechamentos();
    }
  }
});

$("pesquisa").addEventListener("input", () => {
  paginaAtendimentosAtual = 1;
  renderizarTabela();
});

$("btnFiltrar").addEventListener("click", () => {
  paginaAtendimentosAtual = 1;
  renderizarTabela();
});

$("btnLimpar").addEventListener("click", () => {
  $("pesquisa").value = "";
  $("dataInicial").value = "";
  $("dataFinal").value = "";
  $("filtroAtendente").value = "";
  $("filtroCanal").value = "";
  $("filtroResolutividade").value = "";
  $("filtroOS").value = "";

  paginaAtendimentosAtual = 1;
  carregarPaginaAtendimentosServidor();
});

if ($("mesPdfAtendimentos")) {
  const competenciaAtual = hojeISO().slice(0, 7);
  $("mesPdfAtendimentos").value = competenciaAtual;
  $("mesInicioExcluirAtendimentos").value = competenciaAtual;
  $("mesFimExcluirAtendimentos").value = competenciaAtual;
}

$("btnGerarPdfExcluirAvaliados")?.addEventListener(
  "click",
  gerarPdfELimparMes
);

$("btnExcluirTodosAtendimentosMes")?.addEventListener(
  "click",
  excluirTodosAtendimentosDoMes
);

$("selecionarAtendimentosPagina")?.addEventListener(
  "change",
  evento => {
    const selecionar = evento.currentTarget.checked;

    atendimentosVisiveisPagina.forEach(item => {
      if (item.id === null || item.id === undefined) return;

      const id = String(item.id);
      if (selecionar) {
        atendimentosSelecionados.set(id, item);
      } else {
        atendimentosSelecionados.delete(id);
      }
    });

    renderizarTabela();
  }
);

tabela?.addEventListener("change", evento => {
  const checkbox = evento.target.closest(
    ".checkbox-selecao-atendimento"
  );
  if (!checkbox) return;

  const id = checkbox.dataset.idAtendimento;
  if (!id) return;

  if (checkbox.checked) {
    const item = atendimentosVisiveisPagina.find(
      registro => String(registro.id) === id
    );

    if (!item) {
      alert("Não foi possível localizar o atendimento selecionado. Atualize a lista e tente novamente.");
      renderizarTabela();
      return;
    }

    atendimentosSelecionados.set(id, item);
  } else {
    atendimentosSelecionados.delete(id);
  }

  atualizarControlesSelecaoAtendimentos();
});

$("btnLimparSelecaoAtendimentos")?.addEventListener(
  "click",
  () => {
    atendimentosSelecionados.clear();
    renderizarTabela();
  }
);

$("btnExcluirAtendimentosSelecionados")?.addEventListener(
  "click",
  excluirAtendimentosSelecionados
);

function mostrarDataAtual() {
  const agora = new Date();
  const data = new Intl.DateTimeFormat("pt-BR", {
    timeZone: FUSO_HORARIO_BRASILIA,
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric"
  }).format(agora);
  const horario = formatarHorarioBrasilia(agora);

  $("dataAtualDia").textContent = data;
  $("dataAtualHora").textContent = horario;
  $("horarioBrasilia").value = horario;
}


// =========================
// NAVEGAÇÃO DO PAINEL
// =========================

function marcarMenuAtivo(botao) {
  document.querySelectorAll(".menu-item").forEach(item => {
    item.classList.remove("active");
  });

  if (botao) {
    botao.classList.add("active");
  }
}

function mostrarPagina(nome) {
  const paginas = [
    $("paginaInicio"),
    $("paginaAtendimentos"),
    $("paginaEquipe"),
    $("paginaBonificacao"),
    $("paginaRelatorios"),
    $("paginaConfiguracoes")
  ].filter(Boolean);

  paginas.forEach(pagina => {
    pagina.classList.remove("ativa");
  });

  if (nome === "atendimentos") {
    $("paginaAtendimentos").classList.add("ativa");
    marcarMenuAtivo($("menuAtendimentos"));
    renderizarTabela();

  } else if (nome === "equipe") {
    $("paginaEquipe")?.classList.add("ativa");
    marcarMenuAtivo($("menuEquipe"));
    atualizarPainelEquipe();
    carregarHistoricoPontosEquipe();

  } else if (nome === "bonificacao") {
    if (!exigirGerencia()) return;

    $("paginaBonificacao").classList.add("ativa");
    marcarMenuAtivo($("menuBonificacao"));
    atualizarBonificacao();
    atualizarStatusFechamentoMensal();

  } else if (nome === "relatorios") {
    if (!exigirGerencia()) return;

    $("paginaRelatorios").classList.add("ativa");
    marcarMenuAtivo($("menuRelatorios"));
    atualizarRelatorios();

  } else if (nome === "configuracoes") {
    if (!exigirGerencia()) return;

    $("paginaConfiguracoes").classList.add("ativa");
    marcarMenuAtivo($("menuConfiguracoes"));

  } else {
    $("paginaInicio").classList.add("ativa");
    marcarMenuAtivo($("menuInicio"));
    atualizarCards();
  }

  window.scrollTo({
    top: 0,
    behavior: "smooth"
  });
}


// =========================
// FOTO DA EQUIPE — STORAGE
// =========================

function extensaoFotoEquipe(arquivo) {
  if (arquivo?.type === "image/png") return "png";
  if (arquivo?.type === "image/webp") return "webp";

  return "jpg";
}

function atualizarControlesFotoEquipe() {
  const acoes = $("equipeFotoAcoes");

  if (acoes) {
    acoes.hidden = !gerenciaAutorizada;
  }
}

async function enviarFotoEquipe(arquivo) {
  if (
    !gerenciaAutorizada ||
    !sessaoGerencia?.access_token
  ) {
    alert(
      "Entre na Gerência para alterar a foto."
    );

    return;
  }

  if (!arquivo) return;

  if (
    ![
      "image/png",
      "image/jpeg",
      "image/webp"
    ].includes(arquivo.type)
  ) {
    alert(
      "Use uma imagem PNG, JPG/JPEG ou WEBP."
    );

    return;
  }

  if (arquivo.size > 5 * 1024 * 1024) {
    alert(
      "A foto deve ter no máximo 5 MB."
    );

    return;
  }

  const nome = atendentePerfilSelecionado;
  const base = nome.toLowerCase();

  const arquivoDestino =
    `${base}.${extensaoFotoEquipe(arquivo)}`;

  const status = $("statusFotoEquipe");
  const botao = $("btnAlterarFotoEquipe");

  if (status) {
    status.textContent = "Enviando...";
  }

  if (botao) {
    botao.disabled = true;
  }

  try {
    const resposta = await fetch(
      `${SUPABASE_URL}/storage/v1/object/${SUPABASE_FOTOS_BUCKET}/${arquivoDestino}`,
      {
        method: "POST",
        headers: {
          apikey: SUPABASE_KEY,
          Authorization:
            `Bearer ${sessaoGerencia.access_token}`,
          "Content-Type": arquivo.type,
          "x-upsert": "true"
        },
        body: arquivo
      }
    );

    if (!resposta.ok) {
      throw new Error(await resposta.text());
    }

    FOTOS_EQUIPE[nome] = arquivoDestino;

    const versao = Date.now();

    const foto = $("perfilEquipeFoto");

    if (foto) {
      foto.src =
        `${urlFotoEquipe(nome)}?v=${versao}`;
    }

    const card = document.querySelector(
      `[data-atendente-perfil="${nome}"] .equipe-avatar-v1`
    );

    if (card) {
      card.textContent = "";
      card.style.backgroundImage =
        `url("${urlFotoEquipe(nome)}?v=${versao}")`;
    }

    if (status) {
      status.textContent = "Foto atualizada";
    }

  } catch (erro) {
    console.error(
      "Erro ao enviar foto:",
      erro
    );

    if (status) {
      status.textContent = "";
    }

    alert(
      "Não foi possível alterar a foto."
    );

  } finally {
    if (botao) {
      botao.disabled = false;
    }

    const input = $("inputFotoEquipe");

    if (input) {
      input.value = "";
    }
  }
}

function configurarUploadFotoEquipe() {
  const botao = $("btnAlterarFotoEquipe");
  const input = $("inputFotoEquipe");

  botao?.addEventListener(
    "click",
    () => input?.click()
  );

  input?.addEventListener(
    "change",
    () => enviarFotoEquipe(input.files?.[0])
  );

  atualizarControlesFotoEquipe();
}


// =========================
// EQUIPE — PAINEL INDIVIDUAL
// =========================

let atendentePerfilSelecionado = "Guilherme";

function definirTexto(id, valor) {
  const elemento = $(id);

  if (elemento) {
    elemento.textContent = valor;
  }
}

function atualizarPainelEquipe(
  nome = atendentePerfilSelecionado
) {
  if (!$("paginaEquipe")) return;

  const nomesValidos = [
    "Guilherme",
    "Ronald",
    "Ivo",
    "Juarez"
  ];

  atendentePerfilSelecionado =
    nomesValidos.includes(nome)
      ? nome
      : "Guilherme";

  const base =
    atendimentosAnaliticos.length || !atendimentos.length
      ? atendimentosAnaliticos
      : atendimentos;

  // A pontuação da Equipe é mensal.
  // O histórico continua preservado em `fechamentos_mensais`,
  // mas o painel operacional sempre mostra somente a competência atual.
  const agora = new Date();
  const anoAtual = agora.getFullYear();
  const mesAtual = String(agora.getMonth() + 1).padStart(2, "0");
  const competenciaAtualEquipe = `${anoAtual}-${mesAtual}`;

  const itens = base.filter(
    item =>
      String(item.atendente || "").trim() ===
        atendentePerfilSelecionado &&
      String(item.data || "").slice(0, 7) ===
        competenciaAtualEquipe
  );

  const total = itens.length;
  const itensPontuaveis =
    itens.filter(atendimentoPodePontuar);

  const resolvidos = itens.filter(
    atendimentoResolvido
  ).length;

  const taxa = total
    ? Math.round((resolvidos / total) * 100)
    : 0;

  const pontosBase = itensPontuaveis.reduce(
    (soma, item) =>
      soma + pontosDoAtendimento(item),
    0
  );

  const penalizacaoTotal = itensPontuaveis.reduce(
    (soma, item) =>
      soma + penalizacaoDoAtendimento(item),
    0
  );

  const pontos =
    pontosBase + penalizacaoTotal;

  const classificados =
    itensPontuaveis.filter(
      item => item.classificacao
    ).length;

  const media =
    classificados
      ? pontos / classificados
      : 0;

  const simples =
    itensPontuaveis.filter(
      item => item.classificacao === "Simples"
    ).length;

  const normal =
    itensPontuaveis.filter(
      item => item.classificacao === "Normal"
    ).length;

  const complexo =
    itensPontuaveis.filter(
      item => item.classificacao === "Complexo"
    ).length;

  const excelente =
    itensPontuaveis.filter(
      item => item.classificacao === "Excelente"
    ).length;

  const errosLeves =
    itensPontuaveis.filter(
      item => item.tipo_erro === "Leve"
    ).length;

  const errosGraves =
    itensPontuaveis.filter(
      item => item.tipo_erro === "Grave"
    ).length;

  const totalPenalizacoes =
    errosLeves + errosGraves;

  const progresso = Math.max(
    0,
    Math.min(
      100,
      (pontos / 350) * 100
    )
  );

  definirTexto(
    "perfilEquipeNome",
    atendentePerfilSelecionado
  );

  const inicial =
    atendentePerfilSelecionado
      .charAt(0)
      .toUpperCase();

  definirTexto(
    "perfilEquipeInicial",
    inicial
  );

  const fotoPerfil =
    $("perfilEquipeFoto");

  const inicialPerfil =
    $("perfilEquipeInicial");

  if (fotoPerfil) {
    fotoPerfil.onload = () => {
      fotoPerfil.hidden = false;
      fotoPerfil.style.display = "block";

      if (inicialPerfil) {
        inicialPerfil.style.display = "none";
      }
    };

    fotoPerfil.onerror = () => {
      fotoPerfil.hidden = true;
      fotoPerfil.style.display = "none";

      if (inicialPerfil) {
        inicialPerfil.style.display = "";
      }
    };

    fotoPerfil.hidden = true;
    fotoPerfil.style.display = "none";

    if (inicialPerfil) {
      inicialPerfil.style.display = "";
    }

    fotoPerfil.src =
      `${urlFotoEquipe(atendentePerfilSelecionado)}?v=1`;
  }

  document.querySelectorAll(
    "[data-atendente-perfil]"
  ).forEach(botao => {
    const nomeCard =
      botao.dataset.atendentePerfil || "";

    const avatar =
      botao.querySelector(
        ".equipe-avatar-v1"
      );

    if (!avatar) return;

    const url =
      urlFotoEquipe(nomeCard);

    const img = new Image();

    img.onload = () => {
      avatar.textContent = "";

      avatar.style.backgroundImage =
        `url("${url}?v=1")`;

      avatar.style.backgroundSize = "cover";
      avatar.style.backgroundPosition = "center";
      avatar.style.backgroundRepeat = "no-repeat";
    };

    img.onerror = () => {
      avatar.style.backgroundImage = "";
      avatar.textContent =
        nomeCard.charAt(0).toUpperCase();
    };

    img.src = `${url}?v=1`;
  });

  definirTexto(
    "perfilEquipePontosTopo",
    `${pontos} pts`
  );

  definirTexto(
    "perfilEquipePontos",
    pontos
  );

  definirTexto(
    "perfilEquipeTotal",
    total
  );

  definirTexto(
    "perfilEquipeTaxa",
    `${taxa}%`
  );

  definirTexto(
    "perfilEquipeMedia",
    media.toFixed(2).replace(".", ",")
  );

  definirTexto(
    "perfilEquipePenalizacoes",
    totalPenalizacoes
  );

  definirTexto(
    "perfilEquipeSimples",
    simples
  );

  definirTexto(
    "perfilEquipeNormal",
    normal
  );

  definirTexto(
    "perfilEquipeComplexo",
    complexo
  );

  definirTexto(
    "perfilEquipeExcelente",
    excelente
  );

  definirTexto(
    "perfilEquipeErroLeve",
    errosLeves
  );

  definirTexto(
    "perfilEquipeErroGrave",
    errosGraves
  );

  definirTexto(
    "perfilEquipeProgressoTexto",
    `${pontos} / 350 pts`
  );

  const barra =
    $("perfilEquipeProgressoBarra");

  if (barra) {
    barra.style.width =
      `${progresso}%`;
  }

  const metaResumo =
    document.querySelector(
      "#paginaEquipe .equipe-meta-v1 small"
    );

  if (metaResumo) {
    if (pontos >= 350) {
      metaResumo.textContent =
        "Faixa superior atingida • +20%";
    } else if (pontos >= 250) {
      metaResumo.textContent =
        `${350 - pontos} pts para a faixa superior`;
    } else {
      metaResumo.textContent =
        `${250 - pontos} pts para atingir a meta`;
    }
  }

  document.querySelectorAll(
    "[data-atendente-perfil]"
  ).forEach(botao => {
    botao.classList.toggle(
      "ativo",
      botao.dataset.atendentePerfil ===
      atendentePerfilSelecionado
    );
  });

  renderizarHistoricoPontosEquipe();
}

function renderizarHistoricoPontosEquipe() {
  const tbody = $("historicoPontosEquipe");
  if (!tbody) return;

  const nomes = [
    "Guilherme",
    "Ronald",
    "Ivo",
    "Juarez"
  ];
  const base =
    atendimentosAnaliticos.length || !atendimentos.length
      ? atendimentosAnaliticos
      : atendimentos;
  const registrosPorId = new Map();

  base.forEach(item => {
    if (item.id === null || item.id === undefined) return;
    registrosPorId.set(String(item.id), {
      atendimento_id: String(item.id),
      atendente: String(item.atendente || "").trim(),
      data: String(item.data || "").slice(0, 10),
      pontos: pontosDoAtendimento(item),
      penalizacao: penalizacaoDoAtendimento(item)
    });
  });

  pontosAtendimentosArquivados.forEach(item =>
    registrosPorId.set(String(item.atendimento_id), item)
  );

  const pontosPorCompetencia = new Map();
  registrosPorId.forEach(item => {
    const competencia = String(item.data || "").slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(competencia)) return;
    if (!nomes.includes(item.atendente)) return;

    if (!pontosPorCompetencia.has(competencia)) {
      pontosPorCompetencia.set(competencia, new Map());
    }

    const pontosAtendente =
      pontosPorCompetencia.get(competencia);
    const pontosAtuais =
      Number(pontosAtendente.get(item.atendente) || 0);
    const pontosItem =
      Number(item.pontos || 0) +
      Number(item.penalizacao || 0);

    pontosAtendente.set(
      item.atendente,
      pontosAtuais + pontosItem
    );
  });

  const pontosFechadosPorCompetencia = new Map();
  fechamentosPontosEquipe.forEach(item => {
    const ano = Number(item.ano);
    const mes = Number(item.mes);
    if (!ano || mes < 1 || mes > 12) return;

    const competencia =
      `${ano}-${String(mes).padStart(2, "0")}`;
    if (!pontosFechadosPorCompetencia.has(competencia)) {
      pontosFechadosPorCompetencia.set(competencia, new Map());
    }

    pontosFechadosPorCompetencia
      .get(competencia)
      .set(
        item.atendente,
        Number(item.pontos_liquidos || 0)
      );
  });

  const competencias = new Set([
    ...pontosPorCompetencia.keys(),
    ...pontosFechadosPorCompetencia.keys()
  ]);

  if (!competencias.size) {
    const mensagem = erroHistoricoPontos
      ? "Não foi possível carregar o histórico. Verifique a conexão e a migração de pontos."
      : carregandoHistoricoPontos
        ? "Carregando histórico mensal..."
        : "Nenhuma pontuação mensal registrada.";
    tbody.innerHTML =
      `<tr><td colspan="6">${escaparHTML(mensagem)}</td></tr>`;
    return;
  }

  const formatarPontos = valor =>
    Number(valor || 0).toLocaleString("pt-BR", {
      maximumFractionDigits: 2
    });

  const linhas = [...competencias]
    .sort((a, b) => b.localeCompare(a))
    .map(competencia => {
      const [ano, mes] = competencia.split("-");
      const pontosAbertos =
        pontosPorCompetencia.get(competencia) || new Map();
      const pontosFechados =
        pontosFechadosPorCompetencia.get(competencia) || new Map();
      const pontosMembros = nomes.map(nome =>
        pontosFechados.has(nome)
          ? Number(pontosFechados.get(nome) || 0)
          : Number(pontosAbertos.get(nome) || 0)
      );
      const totalEquipe = pontosMembros.reduce(
        (soma, pontos) => soma + pontos,
        0
      );

      return `
        <tr>
          <th scope="row">${escaparHTML(rotuloCompetencia(ano, mes))}</th>
          ${pontosMembros.map(pontos =>
            `<td>${formatarPontos(pontos)} pts</td>`
          ).join("")}
          <td><strong>${formatarPontos(totalEquipe)} pts</strong></td>
        </tr>`;
    });

  if (erroHistoricoPontos) {
    linhas.push(`
      <tr>
        <td colspan="6" class="equipe-pontos-historico-aviso">
          Não foi possível atualizar o histórico completo. Verifique a conexão e a migração de pontos.
        </td>
      </tr>`);
  }

  tbody.innerHTML = linhas.join("");
}

async function carregarHistoricoPontosEquipe(forcar = false) {
  if (
    carregandoHistoricoPontos ||
    (historicoPontosCarregado && !forcar)
  ) {
    return;
  }

  carregandoHistoricoPontos = true;
  erroHistoricoPontos = "";
  renderizarHistoricoPontosEquipe();

  try {
    const arquivados = [];
    const tamanhoLote = 1000;

    for (let inicio = 0; ; inicio += tamanhoLote) {
      const resposta = await fetch(
        `${SUPABASE_URL}/rest/v1/${SUPABASE_PONTOS_ARQUIVADOS_TABLE}?select=atendimento_id,atendente,data,pontos,penalizacao&order=data.asc,atendimento_id.asc`,
        {
          headers: {
            ...headersSupabasePublico(),
            "Range": `${inicio}-${inicio + tamanhoLote - 1}`,
            "Range-Unit": "items"
          }
        }
      );

      if (!resposta.ok) {
        throw new Error(await resposta.text());
      }

      const lote = await resposta.json();
      if (!Array.isArray(lote)) {
        throw new Error(
          "O Supabase retornou um histórico de pontos inválido."
        );
      }

      arquivados.push(...lote);
      if (lote.length < tamanhoLote) break;
    }

    let fechamentos = [];
    if (gerenciaAutorizada) {
      const resposta = await fetch(
        `${SUPABASE_URL}/rest/v1/${SUPABASE_FECHAMENTOS_TABLE}?select=ano,mes,atendente,pontos_liquidos&order=ano.desc,mes.desc,atendente.asc`,
        { headers: headersSupabase() }
      );

      if (!resposta.ok) {
        throw new Error(await resposta.text());
      }

      fechamentos = await resposta.json();
      if (!Array.isArray(fechamentos)) {
        throw new Error(
          "O Supabase retornou um histórico de fechamentos inválido."
        );
      }
    }

    pontosAtendimentosArquivados = arquivados;
    fechamentosPontosEquipe = fechamentos;
    historicoPontosCarregado = true;
  } catch (erro) {
    erroHistoricoPontos =
      "Falha ao carregar o histórico mensal de pontos.";
    console.error(
      "Erro ao carregar histórico mensal de pontos:",
      erro
    );
  } finally {
    carregandoHistoricoPontos = false;
    renderizarHistoricoPontosEquipe();
  }
}

function configurarPainelEquipe() {
  document.querySelectorAll(
    "[data-atendente-perfil]"
  ).forEach(botao => {
    botao.addEventListener(
      "click",
      () => {
        atualizarPainelEquipe(
          botao.dataset.atendentePerfil ||
          "Guilherme"
        );
      }
    );
  });
}


// =========================
// RELATÓRIOS
// =========================

function obterDadosRelatorio() {
  const inicial =
    $("relatorioDataInicial")?.value || "";

  const final =
    $("relatorioDataFinal")?.value || "";

  const atendente =
    $("relatorioAtendente")?.value || "";

  const base =
    atendimentosAnaliticos.length || !atendimentos.length
      ? atendimentosAnaliticos
      : atendimentos;

  return base.filter(item => {
    if (inicial && item.data < inicial) {
      return false;
    }

    if (final && item.data > final) {
      return false;
    }

    if (
      atendente &&
      item.atendente !== atendente
    ) {
      return false;
    }

    return true;
  });
}

function atualizarRelatorios() {
  if (!$("paginaRelatorios")) return;

  const lista =
    obterDadosRelatorio();

  const total = lista.length;

  const resolvidos =
    lista.filter(
      atendimentoResolvido
    ).length;

  const naoResolvidos =
    total - resolvidos;

  const taxa =
    total
      ? Math.round(
          (resolvidos / total) * 100
        )
      : 0;

  const chatmix =
    lista.filter(
      a => (a.canal || "Chatmix") === "Chatmix"
    ).length;

  const ligacoes =
    lista.filter(
      a => a.canal === "Ligação"
    ).length;

  $("relTotal").textContent = total;
  $("relResolvidos").textContent = resolvidos;
  $("relNaoResolvidos").textContent =
    naoResolvidos;

  $("relTaxa").textContent =
    `${taxa}%`;

  $("relChatmix").textContent =
    chatmix;

  $("relLigacoes").textContent =
    ligacoes;

  const nomes = [
    "Guilherme",
    "Ronald",
    "Ivo",
    "Juarez"
  ];

  const filtroAtendente =
    $("relatorioAtendente").value;

  const nomesExibidos =
    filtroAtendente
      ? [filtroAtendente]
      : nomes;

  $("tabelaRelatorioAtendentes").innerHTML =
    nomesExibidos.map(nome => {
      const itens =
        lista.filter(
          a => a.atendente === nome
        );

      const qtd = itens.length;

      const ok =
        itens.filter(
          atendimentoResolvido
        ).length;

      const nao = qtd - ok;

      const chats =
        itens.filter(
          a => (a.canal || "Chatmix") === "Chatmix"
        ).length;

      const calls =
        itens.filter(
          a => a.canal === "Ligação"
        ).length;

      const percentual =
        qtd
          ? Math.round((ok / qtd) * 100)
          : 0;

      return `
        <tr>
          <td>
            <strong>${escaparHTML(nome)}</strong>
          </td>
          <td>${qtd}</td>
          <td>${ok}</td>
          <td>${nao}</td>
          <td>${chats}</td>
          <td>${calls}</td>
          <td>
            <strong>${percentual}%</strong>
          </td>
        </tr>
      `;
    }).join("");
}

function obterDadosBonificacao() {
  const inicial =
    $("bonificacaoDataInicial")?.value || "";

  const final =
    $("bonificacaoDataFinal")?.value || "";

  const base =
    atendimentosAnaliticos.length || !atendimentos.length
      ? atendimentosAnaliticos
      : atendimentos;

  return base.filter(item => {
    if (inicial && item.data < inicial) {
      return false;
    }

    if (final && item.data > final) {
      return false;
    }

    return true;
  });
}

function atualizarBonificacao() {
  if (!$("paginaBonificacao")) return;

  const lista =
    obterDadosBonificacao();

  const total =
    lista.length;

  const resolvidos =
    lista.filter(
      atendimentoResolvido
    ).length;

  const taxaEquipe =
    total
      ? Math.round(
          (resolvidos / total) * 100
        )
      : 0;

  if ($("bonifTotal")) {
    $("bonifTotal").textContent = total;
  }

  if ($("bonifResolvidos")) {
    $("bonifResolvidos").textContent =
      resolvidos;
  }

  if ($("bonifTaxaEquipe")) {
    $("bonifTaxaEquipe").textContent =
      `${taxaEquipe}%`;
  }

  const nomes = [
    "Guilherme",
    "Ronald",
    "Ivo",
    "Juarez"
  ];

  const ranking = nomes
    .map(nome => {
      const itens =
        lista.filter(
          a => a.atendente === nome
        );

      const qtd =
        itens.length;

      const ok =
        itens.filter(
          atendimentoResolvido
        ).length;

      const percentual =
        qtd
          ? Math.round((ok / qtd) * 100)
          : 0;

      const pontosBase =
        itens.reduce(
          (s, a) =>
            s + pontosDoAtendimento(a),
          0
        );

      const penalizacoes =
        itens.reduce(
          (s, a) =>
            s + penalizacaoDoAtendimento(a),
          0
        );

      const pontos =
        pontosBase + penalizacoes;

      const classificados =
        itens.filter(
          a =>
            atendimentoPodePontuar(a) &&
            a.classificacao
        ).length;

      const media =
        classificados
          ? pontos / classificados
          : 0;

      return {
        nome,
        qtd,
        ok,
        percentual,
        pontos,
        penalizacoes,
        classificados,
        media
      };
    })
    .sort(
      (a, b) =>
        b.pontos - a.pontos ||
        b.media - a.media ||
        b.percentual - a.percentual ||
        b.ok - a.ok ||
        b.qtd - a.qtd ||
        a.nome.localeCompare(b.nome)
    );

  const rankingEl =
    $("rankingBonificacao");

  if (rankingEl) {
    rankingEl.innerHTML =
      ranking.map((item, indice) => {
        const medalha =
          indice === 0
            ? "🥇"
            : indice === 1
              ? "🥈"
              : indice === 2
                ? "🥉"
                : "🏅";

        const faixa =
          item.pontos >= 350
            ? "Faixa superior • +20%"
            : item.pontos >= 250
              ? "Meta atingida"
              : `${Math.max(
                  0,
                  250 - item.pontos
                )} pts para a meta`;

        return `
          <article class="ranking-card">
            <div class="ranking-posicao">
              ${indice + 1}º
            </div>

            <div class="ranking-medalha">
              ${medalha}
            </div>

            <h4>
              ${escaparHTML(item.nome)}
            </h4>

            <strong>
              ${item.pontos} pts
            </strong>

            <span>
              ${item.qtd} atendimentos •
              média ${item.media
                .toFixed(2)
                .replace(".", ",")} pts •
              ${item.percentual}% resolutividade
            </span>

            <span>
              ${faixa}${
                item.penalizacoes
                  ? ` • penalizações ${item.penalizacoes} pts`
                  : ""
              }
            </span>
          </article>
        `;
      }).join("");
  }

  const lider =
    ranking.find(
      item => item.qtd > 0
    );

  if (lider) {
    if ($("bonifLiderNome")) {
      $("bonifLiderNome").textContent =
        lider.nome;
    }

    if ($("bonifLiderTaxa")) {
      $("bonifLiderTaxa").textContent =
        `${lider.pontos} pts`;
    }

    if ($("bonifLiderResumo")) {
      $("bonifLiderResumo").textContent =
        `${lider.qtd} atendimentos • média ${lider.media
          .toFixed(2)
          .replace(".", ",")} pts • ${lider.percentual}% de resolutividade.`;
    }

  } else {
    if ($("bonifLiderNome")) {
      $("bonifLiderNome").textContent =
        "Nenhum atendimento";
    }

    if ($("bonifLiderTaxa")) {
      $("bonifLiderTaxa").textContent =
        "0 pts";
    }

    if ($("bonifLiderResumo")) {
      $("bonifLiderResumo").textContent =
        "Cadastre e classifique atendimentos para gerar o ranking da equipe.";
    }
  }
}


// =========================
// FECHAMENTO MENSAL DA BONIFICAÇÃO
// =========================

const SUPABASE_FECHAMENTOS_TABLE =
  "fechamentos_mensais";

const ATENDENTES_BONIFICACAO = [
  "Guilherme",
  "Ronald",
  "Ivo",
  "Juarez"
];

function competenciaAtual() {
  const agora = new Date();

  return {
    ano: agora.getFullYear(),
    mes: agora.getMonth() + 1,
    competencia: agora.toLocaleDateString(
      "pt-BR",
      {
        month: "long",
        year: "numeric"
      }
    ).toUpperCase()
  };
}


let competenciaFechamentoSelecionada = null;

function rotuloCompetencia(ano, mes) {
  return new Date(
    Number(ano),
    Number(mes) - 1,
    1
  ).toLocaleDateString(
    "pt-BR",
    {
      month: "long",
      year: "numeric"
    }
  ).toUpperCase();
}

function competenciaSelecionadaFechamento() {
  const seletor =
    $("seletorCompetenciaFechamento");

  if (seletor?.value) {
    const [ano, mes] =
      seletor.value
        .split("-")
        .map(Number);

    if (ano && mes) {
      competenciaFechamentoSelecionada = {
        ano,
        mes,
        competencia:
          rotuloCompetencia(
            ano,
            mes
          )
      };
    }
  }

  return (
    competenciaFechamentoSelecionada ||
    competenciaAtual()
  );
}

function montarSeletorCompetenciaFechamento() {
  const container =
    $("fechamentoCompetencia");

  if (!container) return;

  const atual =
    competenciaSelecionadaFechamento();

  const hoje = new Date();
  const opcoes = [];

  for (let indice = 0; indice < 24; indice += 1) {
    const data =
      new Date(
        hoje.getFullYear(),
        hoje.getMonth() - indice,
        1
      );

    const ano =
      data.getFullYear();

    const mes =
      data.getMonth() + 1;

    opcoes.push({
      ano,
      mes,
      valor:
        `${ano}-${String(mes).padStart(2, "0")}`,
      rotulo:
        rotuloCompetencia(
          ano,
          mes
        )
    });
  }

  const valorAtual =
    `${atual.ano}-${String(atual.mes).padStart(2, "0")}`;

  container.innerHTML = `
    <select
      id="seletorCompetenciaFechamento"
      class="seletor-competencia-fechamento-v1"
      aria-label="Competência do fechamento mensal"
    >
      ${opcoes.map(item => `
        <option
          value="${item.valor}"
          ${item.valor === valorAtual ? "selected" : ""}
        >
          ${item.rotulo}
        </option>
      `).join("")}
    </select>
  `;

  const seletor =
    $("seletorCompetenciaFechamento");

  seletor?.addEventListener(
    "change",
    async () => {
      competenciaSelecionadaFechamento();
      previaFechamentoAtual = null;
      await atualizarStatusFechamentoMensal();
    }
  );
}

function intervaloCompetencia(ano, mes) {
  const inicio =
    `${ano}-${String(mes).padStart(2, "0")}-01`;

  const proximoAno =
    mes === 12
      ? ano + 1
      : ano;

  const proximoMes =
    mes === 12
      ? 1
      : mes + 1;

  const fimExclusivo =
    `${proximoAno}-${String(proximoMes).padStart(2, "0")}-01`;

  return {
    inicio,
    fimExclusivo
  };
}

function dataLiberacaoFechamento(ano, mes) {
  const proximoAno =
    mes === 12
      ? ano + 1
      : ano;

  const proximoMes =
    mes === 12
      ? 1
      : mes + 1;

  return new Date(
    proximoAno,
    proximoMes - 1,
    1,
    0,
    0,
    0,
    0
  );
}

function competenciaEncerrada(ano, mes) {
  return new Date() >=
    dataLiberacaoFechamento(
      ano,
      mes
    );
}

function formatarDataLiberacaoFechamento(
  ano,
  mes
) {
  return dataLiberacaoFechamento(
    ano,
    mes
  ).toLocaleDateString("pt-BR");
}

function atendimentosDaCompetencia(
  ano,
  mes
) {
  const {
    inicio,
    fimExclusivo
  } = intervaloCompetencia(
    ano,
    mes
  );

  const base =
    atendimentosAnaliticos.length || !atendimentos.length
      ? atendimentosAnaliticos
      : atendimentos;

  return base.filter(item =>
    item.data &&
    item.data >= inicio &&
    item.data < fimExclusivo
  );
}

function montarFechamentoAtendente(
  nome,
  ano,
  mes,
  competencia,
  listaMes
) {
  const itens =
    listaMes.filter(
      item => item.atendente === nome
    );

  const total =
    itens.length;
  const itensPontuaveis =
    itens.filter(atendimentoPodePontuar);

  const resolvidos =
    itens.filter(
      atendimentoResolvido
    ).length;

  const naoResolvidos =
    total - resolvidos;

  const resolutividade =
    total
      ? Number(
          (
            (resolvidos / total) *
            100
          ).toFixed(2)
        )
      : 0;

  const pontosBrutos =
    itensPontuaveis.reduce(
      (soma, item) =>
        soma + pontosDoAtendimento(item),
      0
    );

  const penalizacoes =
    itensPontuaveis.reduce(
      (soma, item) =>
        soma + penalizacaoDoAtendimento(item),
      0
    );

  const pontosLiquidosTotal =
    pontosBrutos + penalizacoes;

  const simples =
    itensPontuaveis.filter(
      item =>
        item.classificacao === "Simples"
    ).length;

  const normal =
    itensPontuaveis.filter(
      item =>
        item.classificacao === "Normal"
    ).length;

  const complexo =
    itensPontuaveis.filter(
      item =>
        item.classificacao === "Complexo"
    ).length;

  const excelente =
    itensPontuaveis.filter(
      item =>
        item.classificacao === "Excelente"
    ).length;

  const errosLeves =
    itensPontuaveis.filter(
      item =>
        item.tipo_erro === "Leve"
    ).length;

  const errosGraves =
    itensPontuaveis.filter(
      item =>
        item.tipo_erro === "Grave"
    ).length;

  return {
    competencia,
    ano,
    mes,
    atendente: nome,
    total_atendimentos: total,
    resolvidos,
    nao_resolvidos: naoResolvidos,
    resolutividade,
    pontos_brutos: pontosBrutos,
    penalizacoes,
    pontos_liquidos: pontosLiquidosTotal,
    simples,
    normal,
    complexo,
    excelente,
    erros_leves: errosLeves,
    erros_graves: errosGraves,
    meta_individual: 250,
    faixa_superior: 350,
    meta_atingida:
      pontosLiquidosTotal >= 250,
    faixa_superior_atingida:
      pontosLiquidosTotal >= 350
  };
}

async function consultarFechamentosCompetencia(
  ano,
  mes
) {
  if (
    !gerenciaAutorizada ||
    !sessaoGerencia?.access_token
  ) {
    return [];
  }

  const resposta = await fetch(
    `${SUPABASE_URL}/rest/v1/${SUPABASE_FECHAMENTOS_TABLE}?ano=eq.${ano}&mes=eq.${mes}&select=*&order=atendente.asc`,
    {
      headers: headersSupabase()
    }
  );

  if (!resposta.ok) {
    throw new Error(
      await resposta.text()
    );
  }

  return await resposta.json();
}

async function atualizarStatusFechamentoMensal() {
  const competenciaEl =
    $("fechamentoCompetencia");

  const statusEl =
    $("fechamentoStatus");

  const botao =
    $("btnFecharMes");

  if (
    !competenciaEl ||
    !statusEl ||
    !botao
  ) {
    return;
  }

  if (!$("seletorCompetenciaFechamento")) {
    montarSeletorCompetenciaFechamento();
  }

  const {
    ano,
    mes,
    competencia
  } = competenciaSelecionadaFechamento();

  if (!gerenciaAutorizada) {
    statusEl.querySelector(
      "strong"
    ).textContent = "ABERTO";

    botao.disabled = false;

    return;
  }

  try {
    const registros =
      await consultarFechamentosCompetencia(
        ano,
        mes
      );

    const fechado =
      ATENDENTES_BONIFICACAO.every(
        nome =>
          registros.some(
            item =>
              item.atendente === nome
          )
      );

    const encerrada =
      competenciaEncerrada(
        ano,
        mes
      );

    statusEl.querySelector(
      "strong"
    ).textContent =
      fechado
        ? "FECHADO"
        : "ABERTO";

    statusEl.classList.toggle(
      "fechado",
      fechado
    );

    botao.disabled =
      fechado;

    botao.textContent =
      fechado
        ? "Mês fechado"
        : encerrada
          ? "Fechar mês"
          : "Ver prévia";

  } catch (erro) {
    console.error(
      "Erro ao consultar fechamento mensal:",
      erro
    );

    statusEl.querySelector(
      "strong"
    ).textContent = "ERRO";

    botao.disabled = false;
  }
}

let previaFechamentoAtual = null;

function fecharPreviaFechamento() {
  $("modalPreviaFechamento")
    ?.classList.remove("ativo");

  previaFechamentoAtual = null;
}

function renderizarPreviaFechamento(
  resumo,
  competencia
) {
  const tabelaPrevia =
    $("previaFechamentoTabela");

  if (
    !tabelaPrevia ||
    !$("modalPreviaFechamento")
  ) {
    alert(
      "O modal de prévia não foi encontrado. Verifique se o App.jsx da etapa anterior está publicado."
    );

    return false;
  }

  definirTexto(
    "previaFechamentoCompetencia",
    competencia
  );

  const referencia =
    resumo?.[0];

  const confirmar =
    $("confirmarFechamentoMensal");

  if (
    referencia &&
    confirmar
  ) {
    const liberado =
      competenciaEncerrada(
        Number(referencia.ano),
        Number(referencia.mes)
      );

    confirmar.disabled =
      !liberado;

    confirmar.textContent =
      liberado
        ? "Confirmar fechamento"
        : `Disponível em ${formatarDataLiberacaoFechamento(
            Number(referencia.ano),
            Number(referencia.mes)
          )}`;

    confirmar.title =
      liberado
        ? ""
        : `O fechamento definitivo será liberado em ${formatarDataLiberacaoFechamento(
            Number(referencia.ano),
            Number(referencia.mes)
          )}.`;
  }

  tabelaPrevia.innerHTML =
    resumo.map(item => {
      const penalizacao =
        Number(
          item.penalizacoes || 0
        );

      const meta250 =
        item.meta_atingida
          ? "✓ Atingida"
          : `${Math.max(
              0,
              250 - item.pontos_liquidos
            )} pts faltam`;

      const meta350 =
        item.faixa_superior_atingida
          ? "✓ Atingida"
          : `${Math.max(
              0,
              350 - item.pontos_liquidos
            )} pts faltam`;

      return `
        <tr>
          <td>
            <strong>
              ${escaparHTML(item.atendente)}
            </strong>
          </td>

          <td>
            ${item.total_atendimentos}
          </td>

          <td>
            ${Number(
              item.resolutividade || 0
            ).toFixed(0)}%
          </td>

          <td>
            ${item.pontos_brutos} pts
          </td>

          <td>
            ${penalizacao} pts
          </td>

          <td>
            <strong>
              ${item.pontos_liquidos} pts
            </strong>
          </td>

          <td>
            ${meta250}
          </td>

          <td>
            ${meta350}
          </td>
        </tr>
      `;
    }).join("");

  $("modalPreviaFechamento")
    .classList.add("ativo");

  return true;
}

async function fecharMesBonificacao() {
  if (!exigirGerencia()) return;

  const {
    ano,
    mes,
    competencia
  } = competenciaSelecionadaFechamento();

  const listaMes =
    atendimentosDaCompetencia(
      ano,
      mes
    );

  if (!listaMes.length) {
    alert(
      `Não existem atendimentos em ${competencia} para fechar.`
    );

    return;
  }

  try {
    const existentes =
      await consultarFechamentosCompetencia(
        ano,
        mes
      );

    if (existentes.length) {
      alert(
        `${competencia} já possui registros de fechamento. O sistema não criará um fechamento duplicado.`
      );

      await atualizarStatusFechamentoMensal();

      return;
    }

  } catch (erro) {
    console.error(
      "Erro ao validar fechamento existente:",
      erro
    );

    alert(
      "Não foi possível validar o histórico antes do fechamento."
    );

    return;
  }

  const semClassificacao =
    listaMes.filter(
      item =>
        atendimentoPodePontuar(item) &&
        !item.classificacao
    );

  if (semClassificacao.length) {
    alert(
      `Ainda existem ${semClassificacao.length} atendimento(s) sem classificação em ${competencia}. ` +
      `Classifique todos antes de fechar o mês.`
    );

    return;
  }

  const resumo =
    ATENDENTES_BONIFICACAO.map(
      nome =>
        montarFechamentoAtendente(
          nome,
          ano,
          mes,
          competencia,
          listaMes
        )
    );

  previaFechamentoAtual = {
    ano,
    mes,
    competencia,
    resumo
  };

  renderizarPreviaFechamento(
    resumo,
    competencia
  );
}

async function confirmarFechamentoMensal() {
  if (
    !exigirGerencia() ||
    !previaFechamentoAtual
  ) {
    return;
  }

  const {
    ano,
    mes,
    competencia,
    resumo
  } = previaFechamentoAtual;

  const botao =
    $("confirmarFechamentoMensal");

  if (!competenciaEncerrada(ano, mes)) {
    alert(
      `${competencia} ainda está em andamento. ` +
      `O fechamento definitivo será liberado em ${formatarDataLiberacaoFechamento(
        ano,
        mes
      )}.`
    );

    return;
  }

  if (botao) {
    botao.disabled = true;
    botao.textContent = "Fechando...";
  }

  try {
    const existentes =
      await consultarFechamentosCompetencia(
        ano,
        mes
      );

    if (existentes.length) {
      fecharPreviaFechamento();
      await atualizarStatusFechamentoMensal();

      alert(
        `${competencia} já foi fechado.`
      );

      return;
    }

    const resposta = await fetch(
      `${SUPABASE_URL}/rest/v1/${SUPABASE_FECHAMENTOS_TABLE}`,
      {
        method: "POST",
        headers:
          headersSupabase(
            "return=representation"
          ),
        body: JSON.stringify(resumo)
      }
    );

    if (!resposta.ok) {
      throw new Error(
        await resposta.text()
      );
    }

    fecharPreviaFechamento();

    await atualizarStatusFechamentoMensal();

    alert(
      `${competencia} foi fechado com sucesso.`
    );

  } catch (erro) {
    console.error(
      "Erro ao fechar competência:",
      erro
    );

    alert(
      "Não foi possível realizar o fechamento mensal no banco online."
    );

  } finally {
    if (botao) {
      botao.disabled = false;
      botao.textContent =
        "Confirmar fechamento";
    }
  }
}

function fecharHistoricoFechamentos() {
  $("modalHistoricoFechamentos")
    ?.classList.remove("ativo");
}

function rotuloMetaHistorico(
  pontos,
  meta
) {
  const valor =
    Number(pontos || 0);

  if (valor >= meta) {
    return `
      <strong class="historico-meta-atingida-v1">
        ✓ Atingida
      </strong>
    `;
  }

  return `${Math.max(
    0,
    meta - valor
  )} pts faltam`;
}

function normalizarNomeArquivo(valor = "") {
  return String(valor)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function baixarRelatorioFechamentoPDF(chave) {
  const grupo = window.__historicoFechamentosPDF?.[chave];

  if (!grupo) {
    alert("Não foi possível localizar os dados deste fechamento.");
    return;
  }

  const porNome = new Map(
    grupo.registros.map(item => [String(item.atendente || ""), item])
  );

  const registros = ATENDENTES_BONIFICACAO
    .map(nome => porNome.get(nome))
    .filter(Boolean);

  const totalAtendimentos = registros.reduce(
    (soma, item) => soma + Number(item.total_atendimentos || 0),
    0
  );

  const totalPontos = registros.reduce(
    (soma, item) => soma + Number(item.pontos_liquidos || 0),
    0
  );

  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  doc.setFillColor(7, 17, 27);
  doc.rect(0, 0, 297, 32, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("5GNETT — RELATÓRIO DE FECHAMENTO MENSAL", 14, 14);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(185, 201, 216);
  doc.text("Central de Atendimento • Gerência • Bonificação", 14, 21);

  doc.setTextColor(25, 35, 45);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text(String(grupo.competencia || chave), 14, 43);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(90, 102, 115);
  doc.text(`Status: FECHADO`, 14, 50);
  doc.text(`Total de atendimentos: ${totalAtendimentos}`, 70, 50);
  doc.text(`Pontos líquidos somados: ${totalPontos} pts`, 145, 50);

  const linhas = registros.map(item => {
    const pontos = Number(item.pontos_liquidos || 0);
    const meta250 = pontos >= 250 ? "ATINGIDA" : `${Math.max(0, 250 - pontos)} pts faltam`;
    const meta350 = pontos >= 350 ? "ATINGIDA" : `${Math.max(0, 350 - pontos)} pts faltam`;

    return [
      String(item.atendente || ""),
      String(Number(item.total_atendimentos || 0)),
      `${Number(item.resolutividade || 0).toFixed(0)}%`,
      `${Number(item.pontos_brutos || 0)} pts`,
      `${Number(item.penalizacoes || 0)} pts`,
      `${pontos} pts`,
      meta250,
      meta350
    ];
  });

  autoTable(doc, {
    startY: 58,
    head: [[
      "Atendente",
      "Atendimentos",
      "Resolutividade",
      "Pontos brutos",
      "Penalizações",
      "Pontos líquidos",
      "Meta 250",
      "Faixa 350"
    ]],
    body: linhas,
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 8.5,
      cellPadding: 3.2,
      textColor: [35, 45, 55],
      lineColor: [215, 222, 230],
      lineWidth: 0.2
    },
    headStyles: {
      fillColor: [13, 35, 54],
      textColor: [255, 255, 255],
      fontStyle: "bold"
    },
    alternateRowStyles: {
      fillColor: [246, 248, 250]
    },
    columnStyles: {
      0: { cellWidth: 38 },
      1: { halign: "center" },
      2: { halign: "center" },
      3: { halign: "center" },
      4: { halign: "center" },
      5: { halign: "center", fontStyle: "bold" },
      6: { halign: "center" },
      7: { halign: "center" }
    }
  });

  const yFinal = (doc.lastAutoTable?.finalY || 80) + 10;
  doc.setFontSize(8);
  doc.setTextColor(105, 115, 125);
  doc.text(
    "Documento gerado pela Central de Atendimento 5GNETT a partir do fechamento mensal preservado no sistema.",
    14,
    yFinal
  );

  const nome = normalizarNomeArquivo(grupo.competencia || chave) || chave;
  doc.save(`Fechamento-5GNETT-${nome}.pdf`);
}

window.baixarRelatorioFechamentoPDF = baixarRelatorioFechamentoPDF;

function renderizarHistoricoFechamentos(
  dados
) {
  const modalHistorico =
    $("modalHistoricoFechamentos");

  const lista =
    $("historicoFechamentosLista");

  if (
    !modalHistorico ||
    !lista
  ) {
    alert(
      "O modal de histórico não foi encontrado. Verifique se o App.jsx da etapa anterior está publicado."
    );

    return;
  }

  const grupos =
    new Map();

  dados.forEach(item => {
    const chave =
      `${item.ano}-${String(item.mes).padStart(2, "0")}`;

    if (!grupos.has(chave)) {
      grupos.set(
        chave,
        {
          ano: Number(item.ano),
          mes: Number(item.mes),
          competencia:
            item.competencia || chave,
          registros: []
        }
      );
    }

    grupos.get(chave)
      .registros.push(item);
  });

  const competencias =
    [...grupos.values()].sort(
      (a, b) =>
        b.ano - a.ano ||
        b.mes - a.mes
    );

  window.__historicoFechamentosPDF = Object.fromEntries(
    competencias.map(grupo => [
      `${grupo.ano}-${String(grupo.mes).padStart(2, "0")}`,
      grupo
    ])
  );

  definirTexto(
    "historicoTotalCompetencias",
    competencias.length
  );

  definirTexto(
    "historicoUltimoFechamento",
    competencias.length
      ? competencias[0].competencia
      : "—"
  );

  if (!competencias.length) {
    lista.innerHTML = `
      <div class="historico-vazio-v1">
        <strong>
          Nenhum fechamento registrado
        </strong>

        <span>
          As competências encerradas aparecerão aqui automaticamente.
        </span>
      </div>
    `;

    modalHistorico.classList.add(
      "ativo"
    );

    return;
  }

  lista.innerHTML =
    competencias.map(
      (grupo, indice) => {
        const porNome =
          new Map(
            grupo.registros.map(
              item => [
                String(
                  item.atendente || ""
                ),
                item
              ]
            )
          );

        const registrosOrdenados =
          ATENDENTES_BONIFICACAO
            .map(
              nome =>
                porNome.get(nome)
            )
            .filter(Boolean);

        const totalAtendimentos =
          registrosOrdenados.reduce(
            (soma, item) =>
              soma +
              Number(
                item.total_atendimentos || 0
              ),
            0
          );

        const totalPontos =
          registrosOrdenados.reduce(
            (soma, item) =>
              soma +
              Number(
                item.pontos_liquidos || 0
              ),
            0
          );

        return `
          <article class="historico-competencia-v1 ${
            indice === 0
              ? "mais-recente"
              : ""
          }">

            <div class="historico-competencia-topo-v1">

              <div>
                <span class="page-eyebrow">
                  COMPETÊNCIA
                </span>

                <h3>
                  ${escaparHTML(
                    grupo.competencia
                  )}
                </h3>
              </div>

              <div class="historico-competencia-acoes-v2">
                <button
                  type="button"
                  class="historico-btn-download-v2"
                  onclick="window.baixarRelatorioFechamentoPDF('${grupo.ano}-${String(grupo.mes).padStart(2, "0")}')"
                >
                  ↓ Baixar relatório PDF
                </button>
              </div>

              <div class="historico-competencia-indicadores-v1">

                <span>
                  <strong>
                    ${totalAtendimentos}
                  </strong>
                  atendimentos
                </span>

                <span>
                  <strong>
                    ${totalPontos} pts
                  </strong>
                  somados
                </span>

                <span class="historico-fechado-badge-v1">
                  FECHADO
                </span>

              </div>

            </div>

            <div class="historico-tabela-wrap-v1">

              <table class="historico-tabela-v1">

                <thead>
                  <tr>
                    <th>Atendente</th>
                    <th>Atendimentos</th>
                    <th>Resolutividade</th>
                    <th>Pontos brutos</th>
                    <th>Penalizações</th>
                    <th>Pontos líquidos</th>
                    <th>250 pts</th>
                    <th>350 pts</th>
                  </tr>
                </thead>

                <tbody>

                  ${registrosOrdenados.map(
                    item => `
                      <tr>

                        <td>
                          <strong>
                            ${escaparHTML(
                              item.atendente
                            )}
                          </strong>
                        </td>

                        <td>
                          ${Number(
                            item.total_atendimentos || 0
                          )}
                        </td>

                        <td>
                          ${Number(
                            item.resolutividade || 0
                          ).toFixed(0)}%
                        </td>

                        <td>
                          ${Number(
                            item.pontos_brutos || 0
                          )} pts
                        </td>

                        <td>
                          ${Number(
                            item.penalizacoes || 0
                          )} pts
                        </td>

                        <td>
                          <strong class="historico-pontos-liquidos-v1">
                            ${Number(
                              item.pontos_liquidos || 0
                            )} pts
                          </strong>
                        </td>

                        <td>
                          ${rotuloMetaHistorico(
                            item.pontos_liquidos,
                            250
                          )}
                        </td>

                        <td>
                          ${rotuloMetaHistorico(
                            item.pontos_liquidos,
                            350
                          )}
                        </td>

                      </tr>
                    `
                  ).join("")}

                </tbody>

              </table>

            </div>

          </article>
        `;
      }
    ).join("");

  modalHistorico.classList.add(
    "ativo"
  );
}

async function abrirHistoricoFechamentos() {
  if (!exigirGerencia()) return;

  const lista =
    $("historicoFechamentosLista");

  const modalHistorico =
    $("modalHistoricoFechamentos");

  if (
    !modalHistorico ||
    !lista
  ) {
    alert(
      "O modal de histórico não foi encontrado. Verifique se o App.jsx da etapa anterior está publicado."
    );

    return;
  }

  definirTexto(
    "historicoTotalCompetencias",
    "—"
  );

  definirTexto(
    "historicoUltimoFechamento",
    "Carregando..."
  );

  lista.innerHTML = `
    <div class="historico-vazio-v1">

      <strong>
        Carregando histórico...
      </strong>

      <span>
        Consultando os fechamentos preservados no banco de dados.
      </span>

    </div>
  `;

  modalHistorico.classList.add(
    "ativo"
  );

  try {
    const resposta = await fetch(
      `${SUPABASE_URL}/rest/v1/${SUPABASE_FECHAMENTOS_TABLE}?select=*&order=ano.desc,mes.desc,atendente.asc`,
      {
        headers:
          headersSupabase()
      }
    );

    if (!resposta.ok) {
      throw new Error(
        await resposta.text()
      );
    }

    const dados =
      await resposta.json();

    renderizarHistoricoFechamentos(
      Array.isArray(dados)
        ? dados
        : []
    );

  } catch (erro) {
    console.error(
      "Erro ao carregar histórico:",
      erro
    );

    definirTexto(
      "historicoTotalCompetencias",
      "—"
    );

    definirTexto(
      "historicoUltimoFechamento",
      "Erro"
    );

    lista.innerHTML = `
      <div class="historico-vazio-v1">

        <strong>
          Não foi possível carregar o histórico
        </strong>

        <span>
          Verifique a conexão e as permissões da tabela de fechamentos.
        </span>

      </div>
    `;
  }
}

function aplicarEstiloSeletorCompetenciaFechamento() {
  if (
    document.getElementById(
      "estiloSeletorCompetenciaFechamento"
    )
  ) {
    return;
  }

  const estilo =
    document.createElement("style");

  estilo.id =
    "estiloSeletorCompetenciaFechamento";

  estilo.textContent = `
    .seletor-competencia-fechamento-v1 {
      min-width: 180px;
      height: 36px;
      padding: 0 34px 0 11px;
      border: 1px solid rgba(75, 120, 155, .42);
      border-radius: 9px;
      outline: none;
      background: #071725;
      color: #eaf4fc;
      font: inherit;
      font-size: 12px;
      font-weight: 800;
      letter-spacing: .25px;
      cursor: pointer;
    }

    .seletor-competencia-fechamento-v1:focus {
      border-color: rgba(34, 164, 255, .78);
      box-shadow: 0 0 0 3px rgba(34, 164, 255, .09);
    }

    body.tema-claro .seletor-competencia-fechamento-v1 {
      border-color: #d7e3ec;
      background: #ffffff;
      color: #173247;
    }
  `;

  document.head.appendChild(
    estilo
  );
}

aplicarEstiloSeletorCompetenciaFechamento();
montarSeletorCompetenciaFechamento();

if ($("btnFecharMes")) {
  $("btnFecharMes").addEventListener(
    "click",
    fecharMesBonificacao
  );
}

if ($("fecharPreviaFechamento")) {
  $("fecharPreviaFechamento").addEventListener(
    "click",
    fecharPreviaFechamento
  );
}

if ($("cancelarPreviaFechamento")) {
  $("cancelarPreviaFechamento").addEventListener(
    "click",
    fecharPreviaFechamento
  );
}

if ($("confirmarFechamentoMensal")) {
  $("confirmarFechamentoMensal").addEventListener(
    "click",
    confirmarFechamentoMensal
  );
}

if ($("modalPreviaFechamento")) {
  $("modalPreviaFechamento").addEventListener(
    "click",
    e => {
      if (
        e.target ===
        $("modalPreviaFechamento")
      ) {
        fecharPreviaFechamento();
      }
    }
  );
}

if ($("btnHistoricoFechamentos")) {
  $("btnHistoricoFechamentos").addEventListener(
    "click",
    abrirHistoricoFechamentos
  );
}

if ($("fecharHistoricoFechamentos")) {
  $("fecharHistoricoFechamentos").addEventListener(
    "click",
    fecharHistoricoFechamentos
  );
}

if ($("okHistoricoFechamentos")) {
  $("okHistoricoFechamentos").addEventListener(
    "click",
    fecharHistoricoFechamentos
  );
}

if ($("modalHistoricoFechamentos")) {
  $("modalHistoricoFechamentos").addEventListener(
    "click",
    e => {
      if (
        e.target ===
        $("modalHistoricoFechamentos")
      ) {
        fecharHistoricoFechamentos();
      }
    }
  );
}


const menuInicio =
  $("menuInicio");

const menuAtendimentos =
  $("menuAtendimentos");

const menuEquipe =
  $("menuEquipe");

const menuRelatorios =
  $("menuRelatorios");

const menuConfiguracoes =
  $("menuConfiguracoes");

const menuBonificacao =
  $("menuBonificacao");

const btnNovoAtendimentoTopo =
  $("btnNovoAtendimentoTopo");

if (menuInicio) {
  menuInicio.addEventListener(
    "click",
    () => mostrarPagina("inicio")
  );
}

if (menuAtendimentos) {
  menuAtendimentos.addEventListener(
    "click",
    () => mostrarPagina("atendimentos")
  );
}

if (menuEquipe) {
  menuEquipe.addEventListener(
    "click",
    () => mostrarPagina("equipe")
  );
}

if (menuRelatorios) {
  menuRelatorios.addEventListener(
    "click",
    () => mostrarPagina("relatorios")
  );
}

if (menuBonificacao) {
  menuBonificacao.addEventListener(
    "click",
    () => mostrarPagina("bonificacao")
  );
}

if (menuConfiguracoes) {
  menuConfiguracoes.addEventListener(
    "click",
    () => mostrarPagina("configuracoes")
  );
}

if (btnNovoAtendimentoTopo) {
  btnNovoAtendimentoTopo.addEventListener(
    "click",
    () => abrirModal()
  );
}

if ($("btnFiltrarRelatorio")) {
  $("btnFiltrarRelatorio").addEventListener(
    "click",
    atualizarRelatorios
  );
}

if ($("btnLimparRelatorio")) {
  $("btnLimparRelatorio").addEventListener(
    "click",
    () => {
      $("relatorioDataInicial").value = "";
      $("relatorioDataFinal").value = "";
      $("relatorioAtendente").value = "";

      atualizarRelatorios();
    }
  );
}

if ($("btnFiltrarBonificacao")) {
  $("btnFiltrarBonificacao").addEventListener(
    "click",
    atualizarBonificacao
  );
}

if ($("btnLimparBonificacao")) {
  $("btnLimparBonificacao").addEventListener(
    "click",
    () => {
      $("bonificacaoDataInicial").value = "";
      $("bonificacaoDataFinal").value = "";

      atualizarBonificacao();
    }
  );
}

if ($("btnLoginGerencia")) {
  $("btnLoginGerencia").addEventListener(
    "click",
    abrirLoginGerencia
  );
}

if ($("fecharLoginGerencia")) {
  $("fecharLoginGerencia").addEventListener(
    "click",
    fecharLoginGerencia
  );
}

if ($("cancelarLoginGerencia")) {
  $("cancelarLoginGerencia").addEventListener(
    "click",
    fecharLoginGerencia
  );
}

if ($("btnSairGerencia")) {
  $("btnSairGerencia").addEventListener(
    "click",
    sairGerencia
  );
}

if ($("modalLoginGerencia")) {
  $("modalLoginGerencia").addEventListener(
    "click",
    e => {
      if (
        e.target ===
        $("modalLoginGerencia")
      ) {
        fecharLoginGerencia();
      }
    }
  );
}

if ($("formLoginGerencia")) {
  $("formLoginGerencia").addEventListener(
    "submit",
    async e => {
      e.preventDefault();

      const email =
        $("emailGerencia").value.trim();

      const senha =
        $("senhaGerencia").value;

      const erro =
        $("erroLoginGerencia");

      const botao =
        e.submitter;

      erro.hidden = true;

      if (botao) {
        botao.disabled = true;
        botao.textContent =
          "Entrando...";
      }

      try {
        await loginGerencia(
          email,
          senha
        );

        fecharLoginGerencia();

      } catch (falha) {
        console.error(
          "Falha no login da Gerência:",
          falha
        );

        erro.textContent =
          falha.message ||
          "Não foi possível entrar na Gerência.";

        erro.hidden = false;

      } finally {
        if (botao) {
          botao.disabled = false;
          botao.textContent =
            "Entrar na Gerência";
        }
      }
    }
  );
}

async function iniciarSistema() {
  mostrarDataAtual();
  setInterval(mostrarDataAtual, 1000);

  configurarPainelEquipe();

  configurarUploadFotoEquipe();
configurarUploadFotoGerencia();

  await restaurarSessaoGerencia();

  try {
    await carregarAtendimentosOnline();
    await carregarHistoricoPontosEquipe();

    await atualizarStatusFechamentoMensal();

    console.log(
      "5GNETT: banco online conectado."
    );

  } catch (erro) {
    console.error(
      "5GNETT: falha ao carregar Supabase.",
      erro
    );

    const backup =
      JSON.parse(
        localStorage.getItem(
          STORAGE_KEY
        ) || "[]"
      );

    atendimentos =
      Array.isArray(backup)
        ? backup
        : [];

    atendimentosAnaliticos =
      Array.isArray(backup)
        ? [...backup]
        : [];

    atualizarTela();
    atualizarRelatorios();
    atualizarBonificacao();
    atualizarPainelEquipe();

    alert(
      "Não foi possível conectar ao banco online. O sistema exibirá o backup local deste navegador."
    );
  }
}

iniciarSistema();
