// api/dashboard.js
// Le todas as abas da planilha PERPETUO GERAL e devolve um JSON unico
// com os dados dos 5 produtos. O index carrega isso uma vez e filtra local.

import { verifyToken } from '../lib/auth.js';
import crypto from 'crypto';
import { getSheetTitles, batchGetValues } from '../lib/sheets.js';

// Teto de tempo da funcao, em segundos.
//
// Ela le as 45 abas num batchGet so' — incluindo o BACKLOG MQL, que passa
// de 40 mil linhas. Numa execucao fria isso nao cabe no teto padrao da
// Vercel, e a plataforma corta a requisicao: quem chamou recebe erro de
// servidor e NADA aparece no log de runtime, porque a funcao nao chegou a
// quebrar — foi interrompida. Foi o que derrubou toda leitura automatica
// (27/11/2026): no navegador vinha do cache e parecia saudavel.
export const maxDuration = 60;

const SPREADSHEET_ID = '1yw82Xywh0pTDj10Kwq7jfpezE14gyBGwFsbDLiAXjYY';

// Cada produto sabe de quais abas puxar seus dados.
//
// As colunas do investimento sao descobertas pelo CABECALHO, nao pela
// posicao: cada rede exporta num layout diferente e as abas mudam de tempos
// em tempos. Os indices abaixo sao so o plano B, usados quando o cabecalho
// nao e' reconhecido.
const PRODUTOS = {
  'PFCC BRASIL': {
    leads:  'LEADS PFCC BRASIL',
    etapa:  'ETAPA PFCC BRASIL',
    ganhos: 'GANHOS PFCC BRASIL',
    investimento: [
      { rede: 'Meta',     aba: 'INVESTIMENTO META PFCC BRASIL',     colData: 6, colValor: 7 },
      { rede: 'Google',   aba: 'INVESTIMENTO GOOGLE PFCC BRASIL',   colData: 5, colValor: 6 },
      { rede: 'LinkedIn', aba: 'INVESTIMENTO LINKEDIN PFCC BRASIL', colData: 6, colValor: 7 },
    ],
  },
  'PFCC MÉXICO': {
    leads:  'LEADS PFCC MÉXICO',
    etapa:  'ETAPA PFCC MÉXICO',
    ganhos: 'GANHOS PFCC MÉXICO',
    investimento: [
      { rede: 'Meta',     aba: 'INVESTIMENTO META PFCC MEXICO',     colData: 6, colValor: 7 },
      { rede: 'Google',   aba: 'INVESTIMENTO GOOGLE PFCC MEXICO',   colData: 5, colValor: 6 },
      { rede: 'LinkedIn', aba: 'INVESTIMENTO LINKEDIN PFCC MEXICO', colData: 6, colValor: 7 },
    ],
  },
  'PFCC CHILE': {
    leads:  'LEADS PFCC CHILE',
    etapa:  'ETAPA PFCC CHILE',
    ganhos: 'GANHOS PFCC CHILE',
    investimento: [
      { rede: 'Meta',     aba: 'INVESTIMENTO META PFCC CHILE',     colData: 6, colValor: 7 },
      { rede: 'Google',   aba: 'INVESTIMENTO GOOGLE PFCC CHILE',   colData: 5, colValor: 6 },
      { rede: 'LinkedIn', aba: 'INVESTIMENTO LINKEDIN PFCC CHILE', colData: 6, colValor: 7 },
    ],
  },
  'LEAN': {
    leads:  'LEADS LEAN',
    etapa:  'ETAPA LEAN',
    ganhos: 'GANHOS LEAN',
    investimento: [
      { rede: 'Meta',     aba: 'INVESTIMENTO META LEAN',     colData: 6, colValor: 7 },
      { rede: 'LinkedIn', aba: 'INVESTIMENTO LINKEDIN LEAN', colData: 6, colValor: 7 },
      // Google no Lean: F = dia (indice 5), G = valor (indice 6)
      { rede: 'Google',   aba: 'INVESTIMENTO GOOGLE LEAN',   colData: 5, colValor: 6 },
    ],
  },
  'CES': {
    leads:  'LEADS CES',
    etapa:  'ETAPA CES',
    ganhos: 'GANHOS CES',
    investimento: [
      { rede: 'Meta',     aba: 'INVESTIMENTO META CES',     colData: 7, colValor: 8 },
      { rede: 'LinkedIn', aba: 'INVESTIMENTO LINKEDIN CES', colData: 6, colValor: 7 },
      // A aba existia na planilha mas nao estava aqui: o gasto de Google do
      // CES ficava fora do investimento, e o CPL, o CPMQL e o CAC do produto
      // saiam calculados por menos. F = dia (5), G = valor (6).
      { rede: 'Google',   aba: 'INVESTIMENTO GOOGLE CES',   colData: 5, colValor: 6 },
    ],
  },
  // IA: Meta, LinkedIn e Google. Indices a partir de zero, e so plano B —
  // o cabecalho e' lido primeiro. Meta: F = dia (5), G = valor (6).
  // LinkedIn: G = dia (6), H = valor (7). Google: F = dia (5), G = valor (6),
  // o mesmo layout do Google nos outros produtos.
  //
  // PRATICA sem acento, como esta na planilha.
  // Board Advisor: as abas usam so "ADVISOR". As tres redes com o mesmo
  // layout — G = dia (indice 6), H = valor (7). Indices sao plano B: o
  // cabecalho e' lido primeiro.
  'BOARD ADVISOR': {
    leads:  'LEADS ADVISOR',
    etapa:  'ETAPA ADVISOR',
    ganhos: 'GANHOS ADVISOR',
    investimento: [
      { rede: 'Meta',     aba: 'INVESTIMENTO META ADVISOR',     colData: 6, colValor: 7 },
      { rede: 'LinkedIn', aba: 'INVESTIMENTO LINKEDIN ADVISOR', colData: 6, colValor: 7 },
      { rede: 'Google',   aba: 'INVESTIMENTO GOOGLE ADVISOR',   colData: 6, colValor: 7 },
    ],
  },
  'IA NA PRÁTICA': {
    leads:  'LEADS IA NA PRATICA',
    etapa:  'ETAPA IA NA PRATICA',
    ganhos: 'GANHOS IA NA PRATICA',
    investimento: [
      { rede: 'Meta',     aba: 'INVESTIMENTO META IA NA PRATICA',     colData: 5, colValor: 6 },
      { rede: 'LinkedIn', aba: 'INVESTIMENTO LINKEDIN IA NA PRATICA', colData: 6, colValor: 7 },
      { rede: 'Google',   aba: 'INVESTIMENTO GOOGLE IA NA PRATICA',   colData: 5, colValor: 6 },
    ],
  },
};

// ── Separacao por pais dentro da mesma conta ─────────────────────────────
// Google e LinkedIn exportam Brasil, Mexico e Chile misturados: o pais so
// aparece no nome da campanha. Sem separar, o gasto de LATAM era somado no
// Brasil e os tres CPLs saiam errados.
//
// Comparamos sobre o nome normalizado (minusculo, sem acento, pontuacao
// virando espaco), entao "[MX]", "[ MX ]" e "MEXICO" caem no mesmo teste.
// O \b evita que "mx" case dentro de outra palavra.
//
// ATENCAO ao editar: MX = Mexico, CL = Chile, pelo codigo ISO. Se as
// campanhas estiverem nomeadas ao contrario na plataforma, e' aqui que se
// inverte — e so aqui.
const MARCA_PAIS = {
  'PFCC MÉXICO': /\b(mx|mexico)\b/,
  'PFCC CHILE':  /\b(cl|chile)\b/,
};

// Brasil e' o que sobra: entra tudo que NAO carrega marca de outro pais.
// Mesma logica que o update_all.py usa pra classificar os leads.
const MARCA_LATAM = /\b(mx|mexico|cl|chile)\b/;

// Campanhas que existem mas nao sao de aquisicao dos produtos: eventos,
// pesquisas e afins.
//
// Espelha a CAMPANHAS_FORA do update_all.py de proposito. La estes termos
// ja tiram os LEADS, em todas as redes — se o investimento nao tirasse os
// mesmos, uma campanha de workshop entraria com gasto e sem lead nenhum, e
// o CPL do produto subiria por um motivo que ninguem consegue rastrear.
// Campanhas que carregam um termo do CAMPANHAS_FORA no nome mas trazem
// lead de verdade. Conferido ANTES do bloqueio, senao o termo generico
// vence primeiro.
//
// Esta lista e' o espelho do CAMPANHAS_EXCECAO do funil_denise.py. As duas
// precisam andar juntas: se o lead entra e o investimento nao, a campanha
// aparece com lead e sem custo, e o CPL dela vira zero.
const CAMPANHAS_EXCECAO = ['stanton', 'pesquisa de mercado', 'book digital',
                           'org-dir'];

const CAMPANHAS_FORA = [
  'hotseat', 'summit', 'ppc', 'pesquisa', 'masterclass', 'coautoria',
  'workshop',
  // Board Review: conteudo de marca, nao aquisicao de PFCC. Roda na conta
  // do Meta do Brasil, entao sem este termo o gasto dela entrava no
  // produto e aparecia como campanha por classificar.
  'board review',
];

// Minusculo, sem acento, pontuacao virando espaco: "[TD][PFCC][MX]" vira
// "td pfcc mx", e ai o \b funciona nos testes acima
const normNome = s => String(s || '').toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, ' ').trim();

const ABA_BACKLOG  = 'BACKLOG MQL';
const ABA_REUNIOES = 'BACKLOG REUNIÕES';
const ABA_PERDIDOS = 'BACKLOG PERDIDOS';
const ABA_META     = 'ATUALIZAÇÃO';
const ABA_PREVISTO = 'PREVISTO';

// Metas por produto: CPL, CPMQL, CAC, ROAS e ticket que o budget do mes
// assume. Ficam numa aba em vez de no codigo porque mudam todo mes — e
// quem muda e' o Vitao, na planilha, sem deploy.
const ABA_METAS = 'METAS';
// Espelho da planilha do comercial via IMPORTRANGE. Fica aqui pra escala
// mudar sem deploy: turno novo, férias ou gente entrando entram sozinhos.
const ABA_ESCALA   = 'ESCALA';

// Inside sales não tem turno na escala_comercial: são SDR e closer ao
// mesmo tempo, em horário comercial. Sem estar na aba, ficariam de fora do
// TME — a escala deles vem daqui.
//
// 9h-18h de segunda a sexta. Se mudar, o certo é cadastrar na planilha e
// apagar esta lista: aqui envelhece sem ninguém perceber.
const INSIDE_SALES = [
  'Sarah Leite', 'Thiago Santos', 'Gabriela Morais',
  'Luanna Martins', 'Wellington Andrade', 'Ollavo Costa',
];
const JANELA_INSIDE = [{
  entrada: 9, saida: 18, dias: [1, 2, 3, 4, 5],
  subarea: '', equipe: 'Inside Sales',
}];

function checkAuth(req) {
  // A chave pode vir no header (e' assim que o index manda, lendo o ?k=
  // da URL) ou direto na query. A query existe pra leitura automatica:
  // robo nao manda header customizado, e sem isso a rotina da manha nao
  // consegue ler o dash.
  //
  // Nao afrouxa nada: a chave ja' viaja na URL hoje, no link curto do
  // boardbr.com que redireciona pra ca'. O que entra por aqui e' exatamente
  // o mesmo segredo, comparado do mesmo jeito.
  //
  // Le o ?k= de DUAS fontes. req.query existe no runtime Node da Vercel,
  // mas nao em edge function nem atras de router proprio — e quando nao
  // existe, falha calado. req.url sempre existe, entao e' o plano B.
  const daQuery = () => {
    if (req.query && req.query.k) return String(req.query.k).trim();
    try {
      return new URL(req.url, 'http://x').searchParams.get('k') || '';
    } catch { return ''; }
  };
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
    || daQuery();

  // Chave de link: acesso de quem nao passa pelo SSO (hoje o CEO). E' um
  // segredo fixo na env var, nao um token assinado — por isso nao expira
  // e por isso revogar e' so' trocar a variavel na Vercel.
  //
  // timingSafeEqual em vez de ===: comparando com === da' pra descobrir a
  // chave caractere por caractere medindo o tempo da resposta. Ataque
  // conhecido, e evitar custa tres linhas.
  const chave = process.env.CEO_KEY;
  if (chave && token) {
    const a = Buffer.from(token), b = Buffer.from(chave);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return 'link';
  }

  const secret = process.env.SESSION_SECRET;
  return secret ? verifyToken(token, secret) : null;
}

function parseNum(v) {
  if (v === undefined || v === null || v === '') return 0;
  const s = String(v).replace(/[R$\s%]/g, '').replace(/\./g, '').replace(',', '.');
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}

// Score tem parser proprio: o parseNum acima e' de moeda brasileira e
// descarta o ponto achando que e' separador de milhar — "6.45" viraria 645.
// Aqui o ponto E' decimal, e a virgula tambem, por seguranca.
function parseScore(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = parseFloat(String(v).trim().replace(',', '.'));
  if (isNaN(n)) return null;
  // Score de verdade vai de 0 a 10; acima disso e' lixo no campo
  return n >= 0 && n <= 100 ? n : null;
}

// Aceita 12/08/2026 ou 2026-08-12 e devolve sempre DD/MM
function normalizarData(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  if (s.includes('/')) {
    const [d, m] = s.split('/');
    if (!d || !m) return null;
    return `${d.padStart(2, '0')}/${m.padStart(2, '0')}`;
  }
  if (s.includes('-')) {
    const [, m, d] = s.split('-');
    if (!d || !m) return null;
    return `${d.slice(0, 2).padStart(2, '0')}/${m.padStart(2, '0')}`;
  }
  return null;
}

// Minusculas, sem acento — pra comparar cabecalho sem depender de grafia
const chave = s => String(s || '').toLowerCase().trim()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// ── Onde estao as colunas do investimento ────────────────────────────────
// Cada rede exporta com nomes proprios (Meta em ingles, Google e LinkedIn
// as vezes em portugues), entao cada campo aceita varios rotulos. O que nao
// for encontrado volta -1 e simplesmente nao e' lido.
const ROTULOS = {
  data:     ['day', 'dia', 'data', 'date', 'reporting starts'],
  // "campaign name" antes de "campaign": no LinkedIn existem as duas
  // colunas (Campaign Name e Campaign Group Name) e a busca frouxa por
  // "campaign" acharia a primeira que aparecesse
  campanha: ['campaign name', 'campanha', 'nome da campanha', 'campaign'],
  conjunto: ['ad set name', 'conjunto', 'nome do conjunto de anuncios',
             'ad set', 'grupo de anuncios', 'ad group name', 'ad group'],
  anuncio:  ['ad name', 'anuncio', 'nome do anuncio', 'creative name', 'ad'],
  // Campo proprio, nao um apelido de conjunto: no LinkedIn a hierarquia e'
  // Campaign Group > Campaign > Ad, ou seja, o inverso do Meta. O grupo e'
  // o nivel de cima — e e' ele que a utm_campaign do lead carrega.
  grupo:    ['campaign group name', 'campaign group', 'grupo de campanhas'],
  // O Google grava o ID numerico na utm_campaign do lead, nao o nome.
  // Entao o cruzamento e' por ID e o nome serve so pra exibir. Precisa vir
  // como campo proprio: 'ad id' bate exato na passada 1 e fica reservado,
  // senao a busca frouxa por 'ad' levaria essa coluna pro anuncio.
  idCampanha: ['ad id', 'campaign id', 'id da campanha', 'ad group id', 'id'],
  valor:    ['amount spent', 'cost in local currency', 'valor gasto',
             'valor usado', 'investimento', 'custo', 'cost', 'spend', 'gasto'],
};

function acharColunas(cabecalho) {
  const cols = {};
  const norm = (cabecalho || []).map(chave);
  const campos = Object.keys(ROTULOS);

  // Passada 1: igualdade exata. E' inequivoca, entao vem antes — sem ela,
  // procurar "ad" acharia "Ad Set Name" e trocaria anuncio por conjunto.
  for (const campo of campos) {
    const nomes = ROTULOS[campo];
    cols[campo] = norm.findIndex(c => c && nomes.some(n => c === chave(n)));
  }

  // Passada 2: "contem", pra pegar "Amount spent (BRL)" e
  // "Cost In Local Currency (Spend)". Colunas ja tomadas na passada 1
  // ficam de fora — no LinkedIn, "campaign" bateria em Campaign Name de
  // novo e o conjunto herdaria a coluna errada.
  const usadas = new Set(Object.values(cols).filter(i => i >= 0));
  for (const campo of campos) {
    if (cols[campo] >= 0) continue;
    const nomes = ROTULOS[campo];
    const i = norm.findIndex((c, idx) =>
      c && !usadas.has(idx) && nomes.some(n => c.includes(chave(n))));
    if (i >= 0) { cols[campo] = i; usadas.add(i); }
  }

  return cols;
}

// ── Um cliente, uma venda ────────────────────────────────────────────────
// O mesmo comprador aparece em varios negocios no Pipedrive (o combo
// CES + HBC vira tres linhas). Somamos o valor e deixamos uma linha so,
// senao o Vol. Ganhos conta a mesma pessoa tres vezes e o CAC sai menor
// do que e'.
//
// Agrupamos por email E MES, nao so por email. A consolidacao roda aqui,
// antes de o front filtrar por periodo — juntar uma venda de maio com uma
// de agosto daria uma linha com uma data so, e o faturamento de um dos
// meses mudaria de lugar. Dentro do mes, o total de cada periodo fica
// identico e so a contagem muda.
//
// A planilha continua intacta: isto e' leitura, nao escrita.
function consolidarPorEmail(ganhos) {
  const grupos = new Map();
  const soltos = [];

  for (const g of ganhos) {
    const email = String(g.email || '').trim().toLowerCase();
    // Sem email nao da pra saber se e' a mesma pessoa — fica como esta
    if (!email) { soltos.push({ ...g, negocios: 1, ids: [g.id] }); continue; }

    // A data ja vem normalizada como DD/MM
    const mes = String(g.data || '').slice(3, 5);
    const chave = email + '|' + mes;

    const atual = grupos.get(chave);
    if (!atual) {
      grupos.set(chave, { ...g, negocios: 1, ids: [g.id], maiorValor: g.valor });
      continue;
    }

    atual.valor += g.valor;
    atual.negocios += 1;
    atual.ids.push(g.id);

    // "Vale?" e' marcacao manual por negocio. Se qualquer um do grupo foi
    // validado, a venda consolidada vale — por isso o campo NAO entra na
    // chave de agrupamento: senao o mesmo comprador viraria duas linhas,
    // uma com os negocios marcados e outra com os nao marcados.
    if (g.vale === 'sim') atual.vale = 'sim';

    // Basta um negocio do grupo ter voltado pro cliente contar como
    // reaplicacao — ele ja tinha entrado antes de qualquer forma
    if (g.reaplicacao) atual.reaplicacao = true;

    // Utms e produto vem do negocio de maior valor: e' o que melhor
    // representa a compra na atribuicao por campanha
    if (g.valor > atual.maiorValor) {
      atual.maiorValor = g.valor;
      atual.id       = g.id;
      atual.produto  = g.produto;
      atual.campanha = g.campanha;
      atual.source   = g.source;
      atual.medium   = g.medium;
      atual.content  = g.content;
      atual.term     = g.term;
    }

    // Data da venda: a mais recente do grupo. Como todos sao do mesmo mes,
    // comparar DD/MM como texto ja ordena certo.
    if ((g.data || '') > (atual.data || '')) atual.data = g.data;

    // Aplicacao: a MAIS ANTIGA. O que interessa e' quando o cliente entrou,
    // e o negocio de maior valor nao e' necessariamente o primeiro contato.
    // Ordenamos por AAAA-MM-DD porque DD/MM/AAAA como texto compara o dia
    // antes do ano — "01/03/2026" viria antes de "28/07/2025".
    const chaveData = s => {
      const p = String(s || '').split('/');
      return p.length === 3 ? `${p[2]}-${p[1]}-${p[0]}` : '';
    };
    if (g.aplicacao && (!atual.aplicacao
        || chaveData(g.aplicacao) < chaveData(atual.aplicacao))) {
      atual.aplicacao = g.aplicacao;
      atual.criacao   = g.criacao;
      atual.dias      = g.dias;
    }
  }

  return [...grupos.values(), ...soltos];
}

// "DD/MM" vira MMDD, pra comparar data sem montar objeto Date
function paraOrdem(ddmm) {
  const [d, m] = String(ddmm || '').split('/');
  return (Number(m) || 0) * 100 + (Number(d) || 0);
}

// Chave de comparacao de nome de aba: sem acento, sem caixa, espaco unico.
const chaveAba = s => String(s || '').toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\s+/g, ' ').trim();

// Le todas as abas em DUAS requisicoes: uma pra listar as que existem e
// uma pra ler todas de uma vez. Devolve na mesma ordem pedida.
//
// Antes eram 45 requisicoes por carregamento, uma por aba. A cota do Google
// e' 60 por minuto: uma recarga ja estourava, e o catch transformava o erro
// de cota em "aba vazia" — o dashboard desenhava zeros sem aviso nenhum.
//
// Duas protecoes no lugar do catch mudo:
//
//  * Aba que nao existe NAO derruba a leitura (o batchGet falharia inteiro
//    por causa dela). Ela volta vazia, mas entra na lista `faltando`, que
//    vai na resposta e aparece na tela.
//
//  * Nome que so difere em acento ou maiuscula ("PRATICA" x "PRÁTICA") e'
//    resolvido pelo titulo real da aba, e registrado em `corrigidas`. Assim
//    uma aba criada sem acento nao some — mas alguem fica sabendo.
//
// Qualquer OUTRO erro (cota, permissao, rede) sobe e vira erro 500 visivel.
// Numero errado sem aviso e' pior que tela de erro.
async function lerAbas(nomes) {
  const titulos = await getSheetTitles({ spreadsheetId: SPREADSHEET_ID });
  const exato   = new Set(titulos);
  const porChave = new Map(titulos.map(t => [chaveAba(t), t]));

  const faltando = [];
  const corrigidas = [];
  // Nome real a ler pra cada posicao, ou null se a aba nao existe
  const reais = nomes.map(nome => {
    if (exato.has(nome)) return nome;
    const achado = porChave.get(chaveAba(nome));
    if (achado) {
      corrigidas.push({ esperado: nome, encontrado: achado });
      return achado;
    }
    faltando.push(nome);
    return null;
  });

  // So as que existem vao pro batchGet, sem repetir
  const unicos = [...new Set(reais.filter(Boolean))];
  const lidos  = await batchGetValues({
    spreadsheetId: SPREADSHEET_ID,
    ranges: unicos.map(n => `'${n.replace(/'/g, "''")}'`),
  });
  const porNome = new Map(unicos.map((n, i) => [n, lidos[i] || []]));

  if (faltando.length) console.warn('abas não encontradas:', faltando);
  if (corrigidas.length) console.warn('abas com nome divergente:', corrigidas);

  return {
    valores: reais.map(n => (n ? porNome.get(n) : [])),
    faltando,
    corrigidas,
  };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Método não permitido.' });
  if (!checkAuth(req)) {
    // Diz O QUE faltou, sem nunca devolver a chave nem parte dela. Sem
    // isso, depurar leitura automatica e' adivinhacao: 401 sozinho nao
    // separa "nao mandei chave" de "mandei a chave errada".
    const temHeader = !!(req.headers.authorization || '').trim();
    let temQuery = false;
    try { temQuery = !!new URL(req.url, 'http://x').searchParams.get('k'); } catch {}
    return res.status(401).json({
      error: 'Sessão inválida ou expirada.',
      recebi: { header: temHeader, query: temQuery,
                ceoKeyConfigurada: !!process.env.CEO_KEY },
    });
  }

  try {
    // Monta a lista de todas as abas que precisamos e busca em paralelo
    const tarefas = [];
    const indice  = {};

    for (const [produto, cfg] of Object.entries(PRODUTOS)) {
      indice[produto] = { leads: tarefas.length };
      tarefas.push(cfg.leads);

      indice[produto].etapa = tarefas.length;
      tarefas.push(cfg.etapa);

      indice[produto].ganhos = tarefas.length;
      tarefas.push(cfg.ganhos);

      indice[produto].investimento = [];
      for (const inv of cfg.investimento) {
        indice[produto].investimento.push({ ...inv, idx: tarefas.length });
        tarefas.push(inv.aba);
      }
    }

    const idxBacklog = tarefas.length;
    tarefas.push(ABA_BACKLOG);

    const idxReunioes = tarefas.length;
    tarefas.push(ABA_REUNIOES);

    const idxPerdidos = tarefas.length;
    tarefas.push(ABA_PERDIDOS);

    const idxMeta = tarefas.length;
    tarefas.push(ABA_META);

    const idxPrevisto = tarefas.length;
    tarefas.push(ABA_PREVISTO);

    const idxMetas = tarefas.length;
    tarefas.push(ABA_METAS);

    const idxEscala = tarefas.length;
    tarefas.push(ABA_ESCALA);

    // `tarefas` agora e' uma lista de NOMES de aba, na mesma ordem de antes
    // — os indices guardados acima continuam valendo.
    const { valores: resultados, faltando: abasFaltando,
            corrigidas: abasCorrigidas } = await lerAbas(tarefas);

    // Colunas de investimento em que o config e o cabecalho discordaram.
    // Vira selo na barra de status: config que envelhece nao pode falhar
    // calado — foi assim que a aba do Meta passou a ler data da coluna
    // errada e jogou o mes inteiro pra fora do periodo.
    const colunasTrocadas = [];

    // ── Monta cada produto ────────────────────────────────────────────────
    const produtos = {};

    for (const [nomeProduto, cfg] of Object.entries(PRODUTOS)) {
      const ref = indice[nomeProduto];

      // Leads por dia: Data | Leads | MQL
      const leadsPorDia = [];
      for (const linha of (resultados[ref.leads] || []).slice(1)) {
        const data = normalizarData(linha[0]);
        if (!data) continue;
        leadsPorDia.push({
          data,
          leads: parseNum(linha[1]),
          mqls:  parseNum(linha[2]),
        });
      }

      // Etapas do funil: Etapa | Qtd (a linha TOTAL fica de fora)
      const etapas = [];
      for (const linha of (resultados[ref.etapa] || []).slice(1)) {
        const nome = String(linha[0] || '').trim();
        if (!nome || nome.toUpperCase() === 'TOTAL') continue;
        etapas.push({ etapa: nome, qtd: parseNum(linha[1]) });
      }

      // Ganhos: uma linha por venda, com "Vale?" na ultima coluna
      const ganhosBrutos = [];
      for (const linha of (resultados[ref.ganhos] || []).slice(1)) {
        const data = normalizarData(linha[0]);
        if (!data) continue;
        ganhosBrutos.push({
          data,
          id:       linha[1] || '',
          nome:     linha[2] || '',
          email:    linha[3] || '',
          produto:  linha[4] || '',
          valor:    parseNum(linha[5]),
          campanha: linha[6] || '',
          source:   linha[7] || '',
          medium:   linha[8] || '',
          content:  linha[9] || '',
          term:     linha[10] || '',
          vale:     String(linha[11] || '').trim().toLowerCase(),
          // Quando o lead entrou: e' o que separa venda da safra do mes de
          // venda de lead antigo. So o backlog do periodo nao resolve —
          // lead de marco nao esta la.
          criacao:   linha[12] || '',
          aplicacao: linha[13] || '',
          dias:      parseNum(linha[14]),
          // Calculado no update_all.py com a MESMA regra do backlog, entao
          // responde por toda venda — inclusive a de lead antigo, que nao
          // esta no backlog do mes e o front nao conseguia classificar
          reaplicacao: String(linha[15] || '').trim() !== '',
          // Permite filtrar faturamento por funil no dashboard
          funil:       linha[16] || '',
        });
      }

      // Mesmo comprador com varios negocios vira uma linha so
      const ganhos = consolidarPorEmail(ganhosBrutos);

      // ── Investimento ────────────────────────────────────────────────
      // Quatro saidas da mesma leitura:
      //   investPorRede / investPorDia / investDiaRede — totais que o
      //     dashboard ja usava
      //   investLinhas — uma linha por dia+campanha+conjunto+anuncio, que
      //     e' o que alimenta a aba Campanhas
      const investPorRede = {};
      const investPorDia  = {};
      const investDiaRede = {};
      const investLinhas  = [];

      for (const inv of ref.investimento) {
        const aba = resultados[inv.idx] || [];
        let totalRede = 0;
        investDiaRede[inv.rede] = {};

        // ── Duas leituras da MESMA aba, de proposito ──────────────────
        //
        // 1) TOTAIS (cards, CPL, CPMQL, ROAS): colunas fixas do config,
        //    exatamente como era antes. Sao os numeros que o time ja
        //    conhece e compara com a planilha na mao.
        //
        // 2) ABA CAMPANHAS: colunas achadas pelo cabecalho, com separacao
        //    por pais e exclusao das campanhas fora de aquisicao.
        //
        // Os dois nao batem, e isso e' esperado: o (2) tira workshop e
        // manda campanha de outro pais pro produto certo. A aba Campanhas
        // mostra essa diferenca na tela pra ninguem achar que e' erro.
        // ── Qual coluna e' a data e qual e' o valor ───────────────────
        // O config manda, MAS so' enquanto o cabecalho confirmar. Config
        // e' posicao fixa: basta alguem inserir uma coluna no meio da aba
        // e ele passa a apontar pro vizinho, sem erro nenhum. Foi o que
        // aconteceu na aba do Meta — a leitura caiu numa coluna de data
        // diferente, as linhas sairam do periodo e o card de objetivo
        // ficou com uma campanha so'.
        //
        // Quando os dois discordam, ganha quem o CABECALHO confirma, e a
        // troca vira aviso na tela. As duas leituras usam o mesmo par, pra
        // nunca voltarem a divergir entre si.
        const cols = acharColunas(aba[0] || []);
        const cab  = (aba[0] || []).map(chave);
        const confirma = (i, nomes) =>
          Number.isInteger(i) && i >= 0 && i < cab.length && !!cab[i]
          && nomes.some(n => cab[i].includes(chave(n)));

        const cData = confirma(inv.colData, ROTULOS.data) ? inv.colData
                    : (cols.data >= 0 ? cols.data : inv.colData);
        const cValor = confirma(inv.colValor, ROTULOS.valor) ? inv.colValor
                     : (cols.valor >= 0 ? cols.valor : inv.colValor);

        for (const [campo, doConfig, usado] of [['data', inv.colData, cData],
                                                ['valor', inv.colValor, cValor]]) {
          if (doConfig === usado) continue;
          colunasTrocadas.push({
            aba: inv.aba, campo,
            config: doConfig, usado,
            cabecalho: (aba[0] || [])[usado] || '(sem cabeçalho)',
          });
          console.warn(`[${inv.aba}] ${campo}: config diz coluna ${doConfig}, `
            + `cabecalho diz ${usado} ("${(aba[0] || [])[usado]}") — usando o cabecalho`);
        }

        for (const linha of aba.slice(1)) {
          const data = normalizarData(linha[cData]);
          const val  = parseNum(linha[cValor]);
          if (!data || !val) continue;

          totalRede += val;
          investPorDia[data] = (investPorDia[data] || 0) + val;
          investDiaRede[inv.rede][data] = (investDiaRede[inv.rede][data] || 0) + val;
        }
        investPorRede[inv.rede] = totalRede;

        // ── Leitura 2: detalhe por campanha ───────────────────────────
        // ── Por que esta leitura NAO usa a coluna do config ──────────
        // Uma aba pode ter DUAS colunas de dinheiro: o gasto por campanha,
        // uma linha por campanha por dia, e um total do dia, preenchido
        // so' numa linha de cada dia. O config aponta pro total (e' o que
        // a leitura 1 quer); o cabecalho acha o detalhe.
        //
        // Em 17/10/2026 eu forcei o config aqui tambem, pra acabar com a
        // divergencia do Google. Resultado: a leitura por campanha passou
        // a ler o total do dia, e como linha sem valor e' descartada,
        // sobrou UMA linha por dia — 286 linhas pra 286 datas. O card de
        // objetivo virou 100% numa campanha so', que era o nome carimbado
        // naquela linha. Revertido.
        //
        // A licao: as duas leituras respondem perguntas diferentes e
        // podem usar colunas diferentes. O que elas NAO podem e' divergir
        // em silencio — por isso o card de Score x MQL ancora o total no
        // card de rede e o de objetivo mostra a diferenca na tela.
        const cDataDet  = cols.data  >= 0 ? cols.data  : cData;
        const cValorDet = cols.valor >= 0 ? cols.valor : cValor;

        const marca = MARCA_PAIS[nomeProduto];
        const filtraPais = !!(marca || nomeProduto === 'PFCC BRASIL');

        const candidatas = [];
        let barradasPorPais = 0;
        // Destas, quantas citavam algum pais — ver a rede de seguranca
        let barradasComPais = 0;

        for (const linha of aba.slice(1)) {
          const data = normalizarData(linha[cDataDet]);
          const val  = parseNum(linha[cValorDet]);
          if (!data || !val) continue;

          // O nome pode estar em Campaign Name ou no grupo, dependendo da
          // exportacao — olhamos os dois
          const nomeCamp = normNome([
            cols.campanha >= 0 ? linha[cols.campanha] : '',
            cols.grupo    >= 0 ? linha[cols.grupo]    : '',
          ].join(' '));

          // Fora de aquisicao: vale pra toda rede e todo produto.
          // A excecao vem antes, pelo mesmo motivo do script Python.
          if (!CAMPANHAS_EXCECAO.some(t => nomeCamp.includes(t))
              && CAMPANHAS_FORA.some(t => nomeCamp.includes(t))) continue;

          if (filtraPais) {
            const doPais = marca
              ? marca.test(nomeCamp)         // Mexico/Chile: precisa da marca
              : !MARCA_LATAM.test(nomeCamp); // Brasil: nao pode ter marca
            if (!doPais) {
              barradasPorPais++;
              if (MARCA_LATAM.test(nomeCamp)) barradasComPais++;
              continue;
            }
          }

          candidatas.push({ linha, data, val });
        }

        // Rede de seguranca, so pro caso de as campanhas nao citarem pais
        // nenhum no nome: ai nao da pra classificar e e' melhor listar
        // tudo do que deixar a aba Campanhas vazia sem explicacao.
        //
        // A condicao e' "nenhuma barrada tinha marca de pais". Se as
        // campanhas citam OUTRO pais — o caso da aba do Mexico que tinha
        // so campanha do Chile — a classificacao funcionou e o vazio e' a
        // resposta certa. Sem esse teste, a rede de seguranca devolvia
        // justamente o que o filtro tinha acabado de tirar.
        const usarTodas = filtraPais && marca
          && candidatas.length === 0
          && barradasPorPais > 0
          && !barradasComPais;
        if (usarTodas) {
          console.warn(`[${inv.aba}] nenhuma campanha cita o pais no nome; `
            + `listando a aba inteira em ${nomeProduto}`);
          for (const linha of aba.slice(1)) {
            const data = normalizarData(linha[cDataDet]);
            const val  = parseNum(linha[cValorDet]);
            if (!data || !val) continue;
            const nomeCamp = normNome([
              cols.campanha >= 0 ? linha[cols.campanha] : '',
              cols.grupo    >= 0 ? linha[cols.grupo]    : '',
            ].join(' '));
            if (CAMPANHAS_FORA.some(t => nomeCamp.includes(t))) continue;
            candidatas.push({ linha, data, val });
          }
        }

        for (const { linha, data, val } of candidatas) {
          const txt = i => i >= 0 ? String(linha[i] || '').trim() : '';

          // Hierarquia invertida no LinkedIn: la e' Campaign Group >
          // Campaign > Ad, o contrario do Meta. Quando a aba traz a coluna
          // de grupo, ela E' a campanha, e o "Campaign Name" desce pra
          // conjunto. Sem isso o cruzamento nao acha lead nenhum: a
          // utm_campaign do lead carrega o nome do GRUPO.
          const temGrupo = cols.grupo >= 0;

          investLinhas.push({
            data,
            rede:     inv.rede,
            campanha: temGrupo ? txt(cols.grupo)    : txt(cols.campanha),
            conjunto: temGrupo ? txt(cols.campanha) : txt(cols.conjunto),
            anuncio:  txt(cols.anuncio),
            // So numeros: e' assim que a utm do Google chega no Pipedrive
            idCampanha: cols.idCampanha >= 0
              ? txt(cols.idCampanha).replace(/\D/g, '') : '',
            valor:    val,
          });
        }
      }

      const totalInvestimento = Object.values(investPorRede).reduce((s, v) => s + v, 0);
      const totalLeads = leadsPorDia.reduce((s, d) => s + d.leads, 0);
      const totalMqls  = leadsPorDia.reduce((s, d) => s + d.mqls, 0);

      // So conta faturamento das vendas marcadas como "sim" na coluna Vale?
      const ganhosValidos  = ganhos.filter(g => g.vale === 'sim');
      const totalGanhos    = ganhosValidos.length;
      const faturamento    = ganhosValidos.reduce((s, g) => s + g.valor, 0);

      produtos[nomeProduto] = {
        leadsPorDia,
        etapas,
        ganhos,
        // Quantos NEGOCIOS existiam antes da consolidacao. A aba Ganhos
        // mostra os dois numeros, senao a contagem nao bate com a planilha
        // e parece erro. E' a contagem, nao o array — mandar o array
        // inteiro dobraria o tamanho da resposta a toa.
        qtdNegocios: ganhosBrutos.length,
        investPorRede,
        investPorDia,
        investDiaRede,
        investLinhas,
        kpis: {
          leads:        totalLeads,
          mqls:         totalMqls,
          investimento: totalInvestimento,
          ganhos:       totalGanhos,
          faturamento,
          roas: totalInvestimento ? faturamento / totalInvestimento : 0,
          // MQL e' subconjunto de leads: CPL divide so por leads
          cpl:   totalLeads ? totalInvestimento / totalLeads : 0,
          cpmql: totalMqls   ? totalInvestimento / totalMqls   : 0,
          cac:   totalGanhos ? totalInvestimento / totalGanhos : 0,
        },
      };
    }

    // ── Backlog: uma linha por lead, de todos os produtos ─────────────────
    const backlog = [];
    for (const linha of (resultados[idxBacklog] || []).slice(1)) {
      if (!linha[0]) continue;
      backlog.push({
        id:          linha[0],
        produto:     linha[1]  || '',
        nomeProduto: linha[2]  || '',
        nome:        linha[3]  || '',
        email:       linha[4]  || '',
        cargo:       linha[5]  || '',
        mql:         String(linha[6] || '').trim() !== '',
        funil:       linha[7]  || '',
        reaplicacao: String(linha[8] || '').trim() !== '',
        etapa:       linha[9]  || '',
        proprietario:linha[10] || '',
        status:      linha[11] || '',
        valor:       parseNum(linha[12]),
        aplicacao:   linha[13] || '',
        campanha:    linha[14] || '',
        source:      linha[15] || '',
        // medium e content sao conjunto e anuncio: a aba Campanhas cruza
        // os leads com o investimento por estes campos
        medium:      linha[16] || '',
        content:     linha[17] || '',
        term:        linha[18] || '',
        // So vem preenchido em lead perdido; vazio no resto
        motivoPerda: linha[19] || '',
        dataPerda:   linha[20] || '',
        // Score: null quando o campo esta vazio, pra separar "sem score"
        // de "score zero" — sao coisas diferentes na leitura
        score:       parseScore(linha[21]),
        // Horas úteis da criação até a primeira chamada. null = ainda não
        // atendido OU chamada não registrada — o dado não distingue os dois
        tme:         linha[22] === '' || linha[22] === undefined
                       ? null : parseScore(linha[22]),
        atendidoEm:  linha[23] || '',
        // Data da proxima atividade em aberto, como AAAA-MM-DD. Vazia
        // quando o deal nao tem nenhuma atividade marcada — que e' um
        // estado diferente de "atrasado", e pior: o lead nao aparece em
        // lista de pendencia nenhuma.
        //
        // Guardamos a DATA, nao os dias de atraso: dias calculados na
        // gravacao congelariam ate a proxima rodada do script, enquanto a
        // data deixa o front contar contra hoje e nunca ficar velha.
        proximaAtividade: linha[24] || '',
        ativAbertas:      Number(linha[25]) || 0,
        // As quatro perguntas respondidas (coluna 27, depois do Telefone).
        //
        // TRES estados, nao dois: true, false e null. null e' "a planilha
        // ainda nao tem essa coluna" — acontece entre subir o codigo novo
        // e a primeira rodada do script. Se null virasse false, o grafico
        // de pontuacao ficaria VAZIO nesse intervalo, e pareceria bug.
        // Tres estados, e a leitura e' por VALOR, nao por "tem conteudo".
        //
        //   'sim'  -> true     respondeu as quatro perguntas
        //   'nao'  -> false    nao respondeu
        //   resto  -> null     a planilha ainda nao tem a coluna
        //
        // Antes era "celula nao vazia = true". Parecia igual e nao era: o
        // script gravava string vazia no incompleto, a API do Sheets corta
        // celula vazia no fim da linha, e o lead incompleto chegava aqui
        // como undefined — virava null, "nao sei", e PASSAVA no filtro.
        cadastroCompleto: (() => {
          const v = String(linha[27] ?? '').trim().toLowerCase();
          if (v === 'sim') return true;
          if (v === 'nao' || v === 'não') return false;
          return null;
        })(),
        // Lead que o Rodrigo tirou do TME na mao (lista `excluidos.json`
        // do repo crn-dados). Vem como "sim" ou vazio. O front usa pra
        // nao contar esse lead no tempo medio nem na cobertura.
        excluidoTme: String(linha[28] || '').trim(),
        // Resposta crua da pergunta de renda. Chega suja de proposito —
        // espaco sobrando, "entre 40 a 50 mil", faixa do Mexico em pesos.
        // Quem limpa e' o front, junto da tabela de pontos do MQL.
        renda:       String(linha[29] || '').trim(),
      });
    }

    // ── Reunioes: mesma estrutura do backlog ─────────────────────────────
    const reunioes = [];
    for (const linha of (resultados[idxReunioes] || []).slice(1)) {
      if (!linha[0]) continue;
      reunioes.push({
        id:           linha[0],
        produto:      linha[1]  || '',
        nome:         linha[3]  || '',
        cargo:        linha[5]  || '',
        mql:          String(linha[6] || '').trim() !== '',
        funil:        linha[7]  || '',
        etapa:        linha[8]  || '',
        proprietario: linha[9]  || '',
        status:       linha[10] || '',
        valor:        parseNum(linha[11]),
        dataReuniao:  linha[12] || '',
        tipo:         linha[13] || '',
        realizada:    String(linha[14] || '').trim() !== '',
        assunto:      linha[15] || '',
        campanha:     linha[17] || '',
        source:       linha[18] || '',
      });
    }

    // ── Perdidos: descartes do mes, independente de quando o lead entrou ──
    // Diferente do backlog, aqui a data que importa e' a da PERDA, nao a da
    // aplicacao: um lead de maio descartado agora conta no mes corrente.
    const perdidos = [];
    for (const linha of (resultados[idxPerdidos] || []).slice(1)) {
      if (!linha[0]) continue;
      perdidos.push({
        id:           linha[0],
        produto:      linha[1]  || '',
        nomeProduto:  linha[2]  || '',
        nome:         linha[3]  || '',
        email:        linha[4]  || '',
        cargo:        linha[5]  || '',
        mql:          String(linha[6] || '').trim() !== '',
        funil:        linha[7]  || '',
        etapa:        linha[8]  || '',
        proprietario: linha[9]  || '',
        valor:        parseNum(linha[10]),
        dataPerda:    linha[11] || '',
        motivo:       linha[12] || '',
        aplicacao:    linha[13] || '',
        campanha:     linha[14] || '',
        source:       linha[15] || '',
        medium:       linha[16] || '',
        content:      linha[17] || '',
        term:         linha[18] || '',
      });
    }

    // Quando o update_all.py rodou pela ultima vez. Diferente do
    // atualizadoEm, que e' so a hora desta resposta da API — o que importa
    // pro usuario e' a idade do DADO, nao a do request.
    const linhaMeta = (resultados[idxMeta] || [])[0] || [];
    const dadosDe = String(linhaMeta[1] || '').trim() || null;

    // Quantos leads a lista de exclusao do TME tirou, e de quando ela e'.
    // Formato "N|DD/MM/AAAA HH:MM", ou "erro" quando o script nao
    // conseguiu ler a lista. Vai pra tela: exclusao silenciosa muda o TME
    // e ninguem sabe por que.
    const exclusoes = String(linhaMeta[2] || '').trim() || null;

    // ── Investimento previsto, por dia e por produto ─────────────────
    // Uma linha por dia; as colunas de produto são achadas pelo cabeçalho,
    // não pela posição, pra a aba poder ser reorganizada sem quebrar nada.
    //
    // A recarga é um total do dia, sem quebra por produto: ela é comparada
    // com o investimento geral, não com o de cada um.
    const previsto = {};
    const abaPrev = resultados[idxPrevisto] || [];
    if (abaPrev.length > 1) {
      const cab = (abaPrev[0] || []).map(chave);
      const cData = cab.findIndex(c => c && ['data', 'dia', 'date'].includes(c));
      const cRecarga = cab.findIndex(c => c && c.includes('recarga'));

      // Cada produto pela sua coluna. O nome na aba pode vir com ou sem
      // acento e com hífen ou espaço — comparamos normalizado.
      const colProduto = {};
      for (const nome of Object.keys(PRODUTOS)) {
        const alvo = chave(nome).replace(/[^a-z]/g, '');
        const i = cab.findIndex(c => c && c.replace(/[^a-z]/g, '') === alvo);
        if (i >= 0) colProduto[nome] = i;
      }

      for (const linha of abaPrev.slice(1)) {
        const dia = normalizarData(linha[cData >= 0 ? cData : 0]);
        if (!dia) continue;
        const reg = { produtos: {}, recarga: 0, total: 0 };
        for (const [nome, i] of Object.entries(colProduto)) {
          const v = parseNum(linha[i]);
          reg.produtos[nome] = v;
          reg.total += v;
        }
        if (cRecarga >= 0) reg.recarga = parseNum(linha[cRecarga]);
        previsto[dia] = reg;
      }
    }

    // ── Metas do mes, por produto ───────────────────────────────────
    // Uma linha por produto. As colunas sao achadas pelo cabecalho, igual
    // ao PREVISTO: a aba pode ser reorganizada sem quebrar nada.
    //
    // Numero que faltar vira null, nao zero: zero seria lido como "a meta
    // e' zero" e o dashboard mostraria o produto batendo a meta sempre.
    const metas = {};
    const abaMetas = resultados[idxMetas] || [];
    if (abaMetas.length > 1) {
      const cab = (abaMetas[0] || []).map(chave);
      const col = nomes => cab.findIndex(c => c && nomes.includes(c));
      const cProduto = col(['produto', 'nome']);
      const campos = {
        cpl:        col(['cpl']),
        cpmql:      col(['cpmql', 'cpmql ']),
        txMql:      col(['mql %', 'mql%', 'mql pct']),
        conversao:  col(['conversao', 'conversao %']),
        descarte:   col(['descarte']),
        cac:        col(['cac']),
        ticket:     col(['ticket medio', 'ticket', 'tkm']),
        roas:       col(['roas']),
      };
      for (const linha of abaMetas.slice(1)) {
        const nome = String(linha[cProduto >= 0 ? cProduto : 0] || '').trim();
        if (!nome) continue;
        const reg = {};
        for (const [k, i] of Object.entries(campos)) {
          const bruto = i >= 0 ? linha[i] : '';
          reg[k] = String(bruto).trim() === '' ? null : parseNum(bruto);
        }
        // MQL % e conversao vem como fracao na planilha (0,7 e 0,04).
        // O resto do dashboard fala em percentual, entao converte aqui —
        // um lugar so', em vez de cada tela lembrar de multiplicar.
        if (reg.txMql !== null && reg.txMql <= 1) reg.txMql *= 100;
        if (reg.conversao !== null && reg.conversao <= 1) reg.conversao *= 100;
        if (reg.descarte !== null && reg.descarte <= 1) reg.descarte *= 100;
        metas[nome.toUpperCase()] = reg;
      }
    }

    // ── Escala do comercial ─────────────────────────────────────────
    // Uma linha por turno; a mesma pessoa pode ter vários, inclusive em
    // equipes diferentes. Quem decide qual turno vale para um lead é o
    // front, que conhece o funil dele.
    // Inside sales entra primeiro; quem vier da planilha sobrescreve,
    // porque escala cadastrada vale mais que o padrão daqui
    const escala = {};
    for (const nome of INSIDE_SALES) {
      escala[nome] = JANELA_INSIDE.map(t => ({ ...t }));
    }

    const abaEsc = resultados[idxEscala] || [];
    if (abaEsc.length > 1) {
      // O IMPORTRANGE às vezes deixa linhas em branco antes do cabeçalho
      let linhas = abaEsc.slice();
      while (linhas.length && !linhas[0].some(c => String(c || '').trim())) {
        linhas.shift();
      }
      const cabE = (linhas[0] || []).map(chave);
      const achaE = (...nomes) => {
        for (const n of nomes) {
          const i = cabE.findIndex(c => c && c.includes(chave(n)));
          if (i >= 0) return i;
        }
        return -1;
      };
      const cNome  = achaE('nome');
      const cCargo = achaE('cargo');
      const cSub   = achaE('subarea', 'subárea');
      const cEnt   = achaE('entrada');
      const cSai   = achaE('saida', 'saída');
      const cDias  = achaE('dias_semana', 'dias semana', 'dias');
      const cEquipe = achaE('equipe_distribuicao', 'equipe');

      // "Seg,Ter,Qua" -> [1,2,3]. Domingo é 0, como no getDay() do JS.
      const DIA_NUM = { dom: 0, seg: 1, ter: 2, qua: 3, qui: 4, sex: 5, sab: 6 };
      const parseDias = t => String(t || '')
        .split(/[,;/]+/)
        .map(d => DIA_NUM[chave(d).slice(0, 3)])
        .filter(d => d !== undefined);

      // "08:00:00" -> 8.0 ; "18:30" -> 18.5
      const parseHora = t => {
        const m = String(t || '').match(/^(\d{1,2}):(\d{2})/);
        return m ? Number(m[1]) + Number(m[2]) / 60 : null;
      };

      const vistos = new Set();
      for (const l of linhas.slice(1)) {
        const nome = String(l[cNome] || '').trim();
        if (!nome) continue;
        // Só quem tem SDR no cargo: Closer, Head e Gerente estão na mesma
        // planilha, mas não recebem lead
        if (cCargo >= 0 &&
            !chave(l[cCargo]).includes('sdr')) continue;
        const ent = parseHora(l[cEnt]);
        const sai = parseHora(l[cSai]);
        const dias = parseDias(l[cDias]);
        // Sem horário ou sem dias não dá pra montar a janela do turno.
        // Closer e Head não têm dias preenchidos — e não entram no TME.
        if (ent === null || sai === null || !dias.length) continue;
        // Primeira linha da planilha para esta pessoa apaga o padrão de
        // inside sales — senão os dois se somariam e a janela ficaria
        // maior que a real
        if (!escala[nome] || !vistos.has(nome)) {
          escala[nome] = [];
          vistos.add(nome);
        }
        escala[nome].push({
          entrada: ent,
          saida: sai,
          dias,
          subarea: String(l[cSub] || '').trim(),
          equipe: String(l[cEquipe] || '').trim(),
        });
      }
    }

    // ── Modo resumo: ?resumo=1 ───────────────────────────────────────
    // A resposta cheia carrega o backlog inteiro, as reunioes e os
    // perdidos — alguns megabytes. Serve pro dashboard, que baixa uma vez
    // e filtra local, mas nao serve pra leitura automatica: qualquer
    // cliente que le por HTTP trunca a resposta no meio e entrega numero
    // pela metade, sem avisar.
    //
    // Este modo devolve SO' os agregados, uns poucos KB. Ele nao recalcula
    // nada: le as mesmas estruturas montadas acima, entao nao tem como
    // divergir do que a tela mostra.
    if (String((req.query && req.query.resumo) || '') === '1') {
      // Ontem em horario de Brasilia. O servidor roda em UTC, e sem o
      // ajuste toda leitura feita de madrugada pegaria o dia errado.
      const agoraBr = new Date(Date.now() - 3 * 3600 * 1000);
      const ontemBr = new Date(agoraBr.getTime() - 24 * 3600 * 1000);
      const dd = d => String(d.getUTCDate()).padStart(2, '0')
                    + '/' + String(d.getUTCMonth() + 1).padStart(2, '0');
      const ontem = dd(ontemBr);
      const mes   = String(agoraBr.getUTCMonth() + 1).padStart(2, '0');
      const doMes = s => String(s || '').slice(3, 5) === mes;

      const mediana = a => {
        if (!a.length) return null;
        const o = [...a].sort((x, y) => x - y), m = o.length >> 1;
        return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2;
      };
      const r2 = n => (n === null ? null : Math.round(n * 100) / 100);

      // Produtos do consolidado. Lista explicita, e nao "todos": Chile
      // esta' parado e IA nao tem meta, entao somar os dois mudaria o
      // numero que o time acompanha. Se mudar, muda aqui.
      const DO_CONSOLIDADO = ['PFCC BRASIL', 'PFCC MÉXICO', 'BOARD ADVISOR',
                              'LEAN', 'CES'];

      const resumoProduto = (nome) => {
        const p = produtos[nome];
        if (!p) return null;

        const diaL = p.leadsPorDia.filter(d => d.data === ontem);
        const mesL = p.leadsPorDia.filter(d => doMes(d.data));
        const som = (a, k) => a.reduce((s, x) => s + x[k], 0);

        const invOntem = p.investPorDia[ontem] || 0;
        const invMes = Object.entries(p.investPorDia)
          .filter(([d]) => doMes(d)).reduce((s, [, v]) => s + v, 0);

        const vendasMes = p.ganhos.filter(g => g.vale === 'sim' && doMes(g.data));
        const fatMes = vendasMes.reduce((s, g) => s + g.valor, 0);
        const mesLeads = som(mesL, 'leads'), mesMqls = som(mesL, 'mqls');

        // Leads do produto NO MES. O backlog traz o ano inteiro — sem
        // este corte a nota e o TME seriam de 41 mil leads em vez dos do
        // mes, e a leitura da manha falaria de um periodo que ninguem
        // pediu. A aplicacao vem "DD/MM/AAAA HH:MM:SS".
        const meus = backlog.filter(b => b.produto === nome
          && String(b.aplicacao || '').slice(3, 5) === mes);
        const notas = meus.map(b => b.score)
          .filter(n => typeof n === 'number' && n > 0);
        const faixas = {};
        for (const n of notas) {
          const f = Math.min(9, Math.max(2, Math.floor(n)));
          faixas[f] = (faixas[f] || 0) + 1;
        }
        // TME: horas ate o primeiro contato. Fora os excluidos a mao.
        const tmes = meus.filter(b => !b.excluidoTme && typeof b.tme === 'number')
                         .map(b => b.tme);

        const prevMes = Object.entries(previsto)
          .filter(([d]) => doMes(d))
          .reduce((s, [, v]) => s + (v.produtos[nome] || 0), 0);

        return {
          ontem: { leads: som(diaL, 'leads'), mqls: som(diaL, 'mqls'),
                   investimento: r2(invOntem),
                   previsto: r2((previsto[ontem] || { produtos: {} })
                                .produtos[nome] || 0) },
          mes: {
            leads: mesLeads, mqls: mesMqls,
            investimento: r2(invMes), investimentoPrevisto: r2(prevMes),
            vendas: vendasMes.length, faturamento: r2(fatMes),
          },
          // Derivadas DO MES, nao do periodo todo. O p.kpis que o
          // dashboard usa e' acumulado desde o inicio da planilha: no
          // PFCC Brasil dava CPL de R$ 85,92 contra R$ 64,32 do mes, 34%
          // a mais. Num resumo diario isso nao e' um numero diferente,
          // e' um numero errado.
          kpis: {
            cpl:   mesLeads ? r2(invMes / mesLeads) : null,
            cpmql: mesMqls  ? r2(invMes / mesMqls)  : null,
            cac:   vendasMes.length ? r2(invMes / vendasMes.length) : null,
            roas:  invMes ? r2(fatMes / invMes) : null,
            txMql: mesLeads ? r2(mesMqls / mesLeads * 100) : null,
          },
          score: {
            comNota: notas.length, semNota: meus.length - notas.length,
            media: r2(notas.length ? notas.reduce((s, n) => s + n, 0) / notas.length : null),
            mediana: r2(mediana(notas)),
            // ICP e' 6 a 10 — mesmo corte do MQL por nota
            pctNoIcp: notas.length
              ? r2(notas.filter(n => n >= 6).length / notas.length * 100) : null,
            porFaixa: faixas,
          },
          tme: { medianaHoras: r2(mediana(tmes)),
                 atendidos: tmes.length, naBase: meus.length },
          // Por rede, SO' O MES. O p.investPorRede e' acumulado de tudo:
          // no PFCC Brasil somava R$ 3,58 milhoes contra R$ 260 mil do
          // mes, 14x. Lado a lado com o resto do resumo, enganava.
          investPorRede: Object.fromEntries(
            Object.entries(p.investDiaRede).map(([rede, dias]) => [
              rede, r2(Object.entries(dias)
                .filter(([d]) => doMes(d))
                .reduce((s, [, v]) => s + v, 0)),
            ])),
        };
      };

      const porProduto = {};
      for (const nome of Object.keys(PRODUTOS)) {
        const r = resumoProduto(nome);
        if (r) porProduto[nome] = r;
      }

      // CONSOLIDADO somado dos agregados, nao recalculado do zero
      // Os parenteses em volta do termo importam: `s + x || 0` agrupa
      // como `(s + x) || 0`, entao um produto sem dado viraria NaN e
      // ZERARIA o acumulado inteiro, silenciosamente.
      const soma = (cam, campo) => DO_CONSOLIDADO.reduce(
        (s, n) => s + ((((porProduto[n] || {})[cam] || {})[campo]) || 0), 0);
      const cLeads = soma('mes', 'leads'), cMqls = soma('mes', 'mqls');
      const cInv = soma('mes', 'investimento'), cVend = soma('mes', 'vendas');
      const cFat = soma('mes', 'faturamento');

      // Cache na borda da Vercel. O dado de origem muda 6x por dia, entao
      // guardar por 15 minutos nao atrasa ninguem.
      //
      // O stale-while-revalidate e' a parte que importa pra leitura
      // automatica: passados os 15 minutos, a borda entrega NA HORA a
      // copia guardada e vai buscar a nova por tras. Sem ele, a primeira
      // chamada depois de um periodo parado dispara a leitura fria das 45
      // abas e estoura de novo — que e' exatamente o 7h da manha, quando
      // ninguem abriu o dashboard a noite inteira.
      //
      // A chave entra na URL, entao ela faz parte do endereco guardado:
      // quem nao tem a chave nao alcanca a copia em cache.
      //
      // O preco: a resposta pode vir de ate um dia atras se ninguem tiver
      // chamado nesse meio tempo. Por isso `dadosDe` vai no corpo — quem
      // le sabe a idade do dado e avisa quando esta velho.
      res.setHeader('Cache-Control',
        'public, s-maxage=900, stale-while-revalidate=86400');

      return res.status(200).json({
        atualizadoEm: new Date().toISOString(),
        dadosDe, exclusoes, ontem, mes,
        // As metas vao junto pra leitura da manha poder dizer "CPL R$ 64
        // contra meta de R$ 65" em vez de so' cuspir o numero solto.
        metas,
        consolidado: {
          ontem: { leads: soma('ontem', 'leads'), mqls: soma('ontem', 'mqls'),
                   investimento: r2(soma('ontem', 'investimento')),
                   previsto: r2(soma('ontem', 'previsto')) },
          mes: { leads: cLeads, mqls: cMqls, investimento: r2(cInv),
                 investimentoPrevisto: r2(soma('mes', 'investimentoPrevisto')),
                 vendas: cVend, faturamento: r2(cFat) },
          kpis: {
            cpl: cLeads ? r2(cInv / cLeads) : null,
            cpmql: cMqls ? r2(cInv / cMqls) : null,
            cac: cVend ? r2(cInv / cVend) : null,
            roas: cInv ? r2(cFat / cInv) : null,
            txMql: cLeads ? r2(cMqls / cLeads * 100) : null,
          },
          produtosSomados: DO_CONSOLIDADO,
        },
        produtos: porProduto,
        abasFaltando, colunasTrocadas, abasCorrigidas,
      });
    }

    return res.status(200).json({
      atualizadoEm: new Date().toISOString(),
      dadosDe,
      exclusoes,
      previsto,
      metas,
      escala,
      produtos,
      backlog,
      reunioes,
      perdidos,
      // Diagnostico de leitura: o front mostra na tela em vez de desenhar
      // zero calado
      abasFaltando,
      colunasTrocadas,
      abasCorrigidas,
    });

  } catch (err) {
    console.error('dashboard error:', err.message);
    // A causa vai pro front: "Falha ao ler a planilha" sozinho nao diz se
    // foi cota, permissao ou rede.
    const cota = /\b429\b|quota|RESOURCE_EXHAUSTED/i.test(err.message);
    return res.status(500).json({
      error: cota
        ? 'Limite de leituras do Google atingido. Espere um minuto e tente de novo.'
        : 'Falha ao ler a planilha: ' + err.message.slice(0, 200),
    });
  }
}
