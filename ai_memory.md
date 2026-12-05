# AI MEMORY — Projeto Painel

**LEITURA OBRIGATÓRIA antes de qualquer ação neste projeto** (código, dados,
PRs, merges, deploys, correções). Quem for mexer no Painel lê este arquivo
primeiro, inteiro. Objetivo: não quebrar nada — sem crash, sem bug novo,
sem perda de dados.

Última atualização: 2026-12-05

---

## Regras que não podem ser quebradas

1. **Nunca mergear PR sem CI verde E aprovação explícita do Vinny.**
2. **Migration antes do código:** a migration
   `20261204000024_transfer_currency.sql` (PR #1) precisa rodar ANTES do
   deploy do código novo. Ela NÃO corrige transferências antigas gravadas
   como BRL.
3. **Apagar dados ou mover dinheiro: só com confirmação do Vinny.**
   Depois de qualquer escrita, mostrar exatamente o que mudou.
4. **Corte de 04/12/2026 nos lançamentos:** os saldos iniciais da Revolut
   foram corrigidos em 04/12/2026 absorvendo todos os movimentos anteriores
   a essa data. NÃO lançar movimentos anteriores a 04/12/2026 sem ajustar
   o saldo inicial. Só lançar movimentos de 04/12/2026 em diante.
5. **Supabase:** a chave enviada pelo Vinny foi recusada (401 Invalid API
   key, 6 tentativas). NÃO pedir outra chave. Correções de produção foram
   feitas pelo SQL Editor no navegador, com o Vinny logado.
6. **Clone local `~/workspace/painel-repo`:** somente leitura de texto.
   Não rodar git, build, testes ou instalações dentro dele sem
   autorização expressa do Vinny.
7. **MCP de produção tem 41 ferramentas** (desde o deploy de
   05/12/2026). `listar_transacoes` está no ar. ATENÇÃO — armadilha:
   o `index.ts` da função `mcp` importa `normalizePersona` de
   `../assistant/lib.ts`, mas o `lib.ts` do repositório NÃO tem essa
   função (foi removida do código). No deploy de 05/12/2026 ela foi
   recolocada À MÃO no fim do `lib.ts` publicado da função `mcp`
   (linhas 973–1015 do bundle). Se alguém republicar a função `mcp`
   a partir do repositório (CLI) sem esse acréscimo, a função quebra
   no boot (HTTP 503). Antes de qualquer deploy de função, conferir
   os imports cruzados entre funções.
8. **Tom e método (pedido do Vinny, 05/12/2026):** decisões em conjunto,
   a IA planeja, o Vinny executa, a IA cobra o resultado. Direto e firme.

---

## Estado atual (2026-12-05)

- `main` em `0310b32` (merge do PR #1). PR #1 MERGEADO em 05/12/2026.
- Migration `20261204000024_transfer_currency.sql` APLICADA em
  produção em 05/12/2026, antes do merge, e verificada (3 colunas +
  constraint presentes).
- **Deploy da função `mcp`: FEITO em 05/12/2026** (editor do painel
  do Supabase, arquivos `../assistant/tools.ts` e `../assistant/lib.ts`
  substituídos pelo código da `main` + reparo do `normalizePersona` —
  ver log). Verificado pelo MCP: `listar_transacoes` responde e o
  `resumo_financeiro` traz a divisão pago x previsto. O MCP passou de
  58 para **41 ferramentas**: 18 ferramentas que só existiam na
  implantação antiga (divergente do repositório) saíram do ar —
  `listar_emails`, `ler_email`, `listar_automacoes`, `criar_automacao`,
  `alternar_automacao`, `excluir_compromisso`, `excluir_tarefa`,
  `excluir_lembrete`, `atualizar_nota`, `mesclar_notas`, `editar_tarefa`,
  `quitar_conta_pendente`, `registrar_diario_dia`, `pular_rotina_hoje`,
  `atualizar_personalidade`, `salvar_conhecimento_cientifico`,
  `consultar_base_cientifica`, `aprovar_conhecimento_cientifico`.
  O código antigo dessas ferramentas continua publicado na função
  `assistant` (bundle antigo), de onde pode ser portado ao repositório
  se o Vinny quiser alguma de volta.
- **Função `assistant` NÃO atualizada:** o código publicado dela
  divergiu do repositório (o `lib.ts` dela tem 1330 linhas contra 972
  no repo; tem `engine.ts` e imports de `../whatsapp/` que o repo não
  tem). Atualizá-la NÃO é troca simples de arquivos — é trabalho
  separado, a planejar. O app web (Vercel) publica a partir da `main`.
- **Backup horário da base de dados: RESOLVIDO em 05/12/2026.**
  O workflow nunca tinha funcionado (falhas desde 28/11/2026). Foram
  três causas em sequência: 1) segredo `SUPABASE_DB_URL` ausente nos
  Actions Secrets; 2) string de conexão direta, que só resolve para
  IPv6 e os runners do GitHub não têm rota IPv6; 3) senha do banco
  rejeitada. Correção aplicada: segredos cadastrados, string do
  **session pooler** (`aws-0-sa-east-1.pooler.supabase.com`, porta
  5432, usuário `postgres.uwmimcybutzjoaoqsooy`) e senha do banco
  redefinida só com letras e números. Execução nº 21 (05/12 22:29):
  SUCESSO — primeiro backup da história do projeto, artefato de
  298.729 bytes. Daqui em diante o backup roda sozinho, de hora em
  hora. A senha nova do banco está no gerenciador de senhas do Vinny.
- **Ordem de trabalho definida pelo Vinny em 05/12/2026:**
  1º backup (RESOLVIDO em 05/12) → 2º merge do PR #1 (FEITO em 05/12,
  com migration aplicada e deploy da função `mcp` no mesmo dia) →
  3º lançamentos pendentes.
- Dados de produção já corrigidos em 04/12 (ver log). Faltam lançamentos
  de dezembro a partir de 04/12 (ver pendências).
- Pendências conhecidas fora desta fila:
  - ~~Meta de peso no Painel desatualizada: mostra 96 kg~~ CORRIGIDA
    em 05/12/2026 via SQL Editor: `target_value` 96 → 100 e título
    para "Recomposição Corporal (100 kg · < 10% BF)", verificado por
    SELECT e pelo MCP.
  - **Bug de exibição (código, não dado):** a Reserva Financeira está
    gravada corretamente com `unit = 'EUR'` no banco. O "R$" que
    aparece é do código: `listar_metas` em
    `nectar/supabase/functions/assistant/tools.ts` (linha ~451) fixa
    `'R$'` para toda meta `financial`, ignorando o `unit` gravado.
    Correção é no código (mapear o código ISO para o símbolo), a
    fazer junto de um próximo deploy da função `mcp`.
    **PR #2 ABERTO em 05/12/2026** (branch `fix/listar-metas-unidade`,
    1 linha: usa o mapa `CURRENCY_SYM` já existente no arquivo).
    Aguardando CI verde e aprovação do Vinny para mergear; depois,
    republicar só o `tools.ts` na função `mcp`.

---

## Log de pedidos do Vinny

### 2026-12-04 — Conectar o Painel via MCP
Pedido: ler, interpretar, sugerir, criar e alterar dados do Painel.
Status: FEITO. MCP verificado (58 ferramentas).

### 2026-12-04 — Resumo do dia no Painel
Pedido: visão de tarefas, hábitos, finanças e projetos.
Status: FEITO sob demanda.

### 2026-12-04 — Sugestões para TDAH e baixa motivação
Pedido: ajustes no Painel adequados a TDAH e baixa motivação.
Status: ENTREGUE, NÃO APLICADO. Aguardando decisão do Vinny.

### 2026-12-04 — Escala DS Lodge na agenda
Pedido: aplicar a escala de 07/12/2026 a 03/01/2027 na agenda do Painel.
Status: FEITO e verificado (turnos noturnos em Amiens, turno diurno em
Connolly em 22/12, sem turno nas noites de 24 e 25/12).

### 2026-12-04 — Investigar divergência de saldos
Pedido: descobrir por que o Painel mostrava €230,94 e os bancos €569,00.
Status: FEITO. Causas: saldos iniciais digitados errados, movimentos de
dezembro faltando e defeitos de código em `nectar/src/lib/finance.ts`.
Relatório: `painel-analise/investigacao-bug-financeiro.md` (workspace da IA).

### 2026-12-04 — Corrigir os defeitos de código
Pedido: "Corrija tudo."
Status: PR #1 aberto — branch `fix/finance-balances`, 17 arquivos,
head `971895e`, com as 6 correções da revisão. CI VERDE em 04/12/2026.
Testes NÃO rodados localmente (ambiente bloqueado); a verificação é o CI.
MERGEADO em 05/12/2026 (merge commit `0310b32`), depois de a migration
ser aplicada em produção. Pendente: deploy da Edge Function `assistant`
para as novidades do MCP entrarem no ar.

### 2026-12-04 — Corrigir os dados de produção
Pedido: corrigir a base real.
Status: FEITO via SQL Editor no navegador (projeto
`uwmimcybutzjoaoqsooy`), verificado por releitura e pelo MCP:
- Duplicata do aluguel de dezembro apagada (linha pendente
  `285f9127-…`); a linha paga foi renomeada para
  "Aluguel (Dezembro/2026)".
- Revolut Pessoal: saldo inicial −€6.742,98 → **−€6.276,35**.
- Revolut Conjunta: saldo inicial €1.751,76 → **€1.638,06**.
- Contas Wise não foram tocadas.

### 2026-12-04 — Notas de conferência no Painel
Pedido: registrar as conferências.
Status: FEITO. 3 notas criadas: "Saldos conferidos — 04/12/2026",
"Klarna conferido — 04/12/2026" e
"Investigação divergência saldos — 04/12/2026".

### 2026-12-04 — Conectar o banco direto (Revolut/Wise)
Pedido: conector direto com os bancos.
Status: NÃO É POSSÍVEL nesta região (nem API direta, nem agregador).
Alternativa em vigor: extratos, prints e e-mails lançados no Painel.

### Pendente — Lançamentos de dezembro
- Salário da semana encerrada em 29/11/2026: líquido **€674,28**
  (48h × €15 = €720 bruto; descontos €45,72), pago em 04/12/2026.
  Ainda NÃO lançado no Painel.
- Movimentos de dezembro a partir de 04/12 que faltarem nos extratos.
Status: ASSUMIDO PELO VINNY em 05/12/2026 ("Depois eu lanço os
saldos"). A fila de 3 etapas está encerrada: 1º backup e 2º merge +
deploy feitos pela IA; 3º lançamentos, com o Vinny.

### 2026-12-05 — Backup horário falhando
Status: INVESTIGAÇÃO CONCLUÍDA em 05/12/2026. O workflow nunca teve uma
execução bem-sucedida (16 falhas, 0 sucessos, desde 28/11/2026). O passo
"Dump and encrypt" morre em 0s: `SUPABASE_DB_URL` vazio no ambiente —
o segredo não está cadastrado nos Actions Secrets do repositório.
Não é erro de rede, de credencial do banco nem do cliente PostgreSQL.
CORREÇÃO EM ANDAMENTO: os segredos foram cadastrados pelo Vinny em
05/12/2026. A execução nº 17 (manual, 05/12 20:58) passou da linha 6,
mas o `pg_dump` falhou: a URL é a de conexão direta, que resolve só
para IPv6, e o runner do GitHub não tem rota IPv6
("Network is unreachable"). Falta trocar o valor de `SUPABASE_DB_URL`
pela connection string do session pooler (porta 5432) e rodar de novo.
A execução nº 18 (05/12 21:43), depois do "Pronto!" do Vinny, falhou
com o erro idêntico e o mesmo host direto — o valor em vigor continua
sendo a string de conexão direta; a troca ainda não valeu.
Na nº 19 (05/12 21:49), com o host do pooler confirmado, a conexão
chegou ao banco mas a autenticação falhou
(`password authentication failed for user "postgres"`): o usuário da
string está sem a ref do projeto e/ou a senha não é a do banco.
Na nº 20 (05/12 22:26), já com a string do diálogo Connect (usuário
`postgres.uwmimcybutzjoaoqsooy`), a autenticação falhou de novo: o
problema restante é a SENHA (o pooler tira o sufixo da ref ao repassar
ao Postgres, por isso o erro mostra só "postgres"). Próximo passo:
redefinir a senha do banco só com letras e números e reconstruir a
string.
RESOLVIDO em 05/12/2026: senha do banco redefinida (só letras e
números), segredo atualizado com a string do session pooler e a
execução nº 21 (22:29) foi o PRIMEIRO SUCESSO do workflow —
"backup ok: 298729 bytes", artefato `db-backup-47577211864` (292 KB)
enviado. Etapa 1 da fila encerrada.

### 2026-12-05 — Criar este arquivo (ai_memory.md)
Pedido: registrar tudo o que foi e vier a ser pedido no projeto, e
tornar a leitura deste arquivo obrigatória antes de qualquer ação.
Status: FEITO em 05/12/2026. Todo pedido novo do Vinny neste projeto
deve ser acrescentado ao log acima, com data e status.

### 2026-12-05 — Corrigir os bugs (só os bugs)
Pedido: "Corrija os bugs, apenas. A função de Assistant eu te
explico depois."
Status: EM ANDAMENTO em 05/12/2026. Escopo: somente o bug de
exibição do `listar_metas` (único defeito de código conhecido e
localizado; varredura confirmou que é a única ocorrência — a outra
menção a 'R$' no arquivo é o padrão intencional para transação sem
moeda). A função `assistant` fica INTOCADA por ordem do Vinny, até
ele explicar o contexto dela. PR #2 aberto (branch
`fix/listar-metas-unidade`, diff de 1 linha usando `CURRENCY_SYM`).
Falta: CI verde → aprovação do Vinny → merge → republicar o
`tools.ts` na função `mcp` → conferir a Reserva com €.

### 2026-12-05 — Corrigir meta de peso e unidade da reserva
Pedido: "Corrigir os dois dados agora."
Status: FEITO em 05/12/2026, com uma retificação de diagnóstico:
- Meta Recomposição Corporal: corrigida via SQL Editor —
  `target_value` 96 → 100 e título atualizado para
  "Recomposição Corporal (100 kg · < 10% BF)". Verificado por
  SELECT pós-update e pelo MCP (`listar_metas`: alvo 100).
- Meta Reserva Financeira: NÃO era erro de dado. O banco guarda
  `unit = 'EUR'` (correto); o "R$" vinha do código do
  `listar_metas`, que fixa 'R$' para metas financeiras. O UPDATE
  de unidade foi cancelado de propósito (mudar para '€' quebraria
  o formato ISO sem corrigir a exibição). Pendência virou bug de
  código, registrado no Estado atual.

### 2026-12-05 — Deploy da função `mcp` (etapa 2, parte final)
Pedido: "Fazer o deploy da função agora" (após o merge do PR #1).
Status: FEITO em 05/12/2026, com incidente corrigido no caminho:
- A função que serve o MCP é a `mcp` (não a `assistant`); ela importa
  `../assistant/tools.ts` e `../assistant/lib.ts`. Os dois arquivos
  foram substituídos no editor do painel do Supabase pelo código da
  `main` pós-merge (tools.ts 1330 linhas, lib.ts 972 linhas,
  conferidos linha a linha) e o deploy retornou sucesso.
- **Incidente:** o primeiro teste retornou HTTP 503. Os logs da
  função mostraram BootFailure: o `index.ts` da `mcp` importa
  `normalizePersona` do `lib.ts`, função que o código novo removeu.
  Reparo: a implementação antiga (extraída do `lib.ts` ainda
  publicado da função `assistant`, com os tipos `AssistantPersona`,
  `PersonaFirmness`, `PersonaEmojis`, as constantes `FIRMNESS_SET`/
  `EMOJI_SET` e o helper `cleanPersonaList`) foi acrescentada ao fim
  do `lib.ts` publicado da `mcp` (ficou com 1015 linhas) e o deploy
  foi refeito com sucesso. Arquivo temporário `persona-patch.txt`
  usado na transferência foi apagado do repositório (commit
  `3b85d91`).
- Verificação externa pelo MCP: 41 ferramentas, `listar_transacoes`
  respondendo (com `valor_original`, `cotacao`, `retornados`) e
  `resumo_financeiro` dez/2026 com `despesas_pagas_brl` 9.499,86 +
  `despesas_previstas_brl` 271,09 = 9.770,95.
- Efeito colateral registrado no Estado atual: o MCP perdeu as 18
  ferramentas que só existiam na implantação antiga. Decisão sobre
  portá-las ao repositório: do Vinny, sem pressa.
- A função `assistant` segue com o código antigo (divergente do
  repositório); atualizá-la é trabalho separado, ainda não pedido
  em definitivo.
