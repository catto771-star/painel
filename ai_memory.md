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
7. **MCP de produção tem 58 ferramentas.** A ferramenta
   `listar_transacoes` só passa a existir depois do merge do PR #1.
8. **Tom e método (pedido do Vinny, 05/12/2026):** decisões em conjunto,
   a IA planeja, o Vinny executa, a IA cobra o resultado. Direto e firme.

---

## Estado atual (2026-12-05)

- `main` em `6d62e33`. PR #1 aberto, CI verde, aguardando merge.
- **Backup horário da base de dados NUNCA FUNCIONOU:** nas 16 execuções
  visíveis no GitHub Actions, 16 falhas e 0 sucessos — a primeira em
  28/11/2026. Causa identificada em 05/12/2026: o segredo
  `SUPABASE_DB_URL` está ausente/vazio nos Secrets do repositório; o
  script aborta na linha 6 antes de o `pg_dump` rodar. Correção: o Vinny
  cadastra o segredo no GitHub (Settings → Secrets → Actions) e confere
  se `BACKUP_PASSPHRASE` existe; depois disparar o workflow manualmente
  e confirmar execução verde com artefato. Atualização 05/12/2026: os
  dois segredos foram cadastrados e a execução nº 17 avançou, mas falhou
  na conexão — a URL usada é a de conexão direta
  (`db.uwmimcybutzjoaoqsooy.supabase.co`), que resolve só para IPv6, e
  os runners do GitHub não têm rota IPv6 ("Network is unreachable").
  Correção: trocar o valor do segredo pela connection string do
  **session pooler** (host `*.pooler.supabase.com`, porta 5432).
  Execução nº 18 (05/12 21:43): FALHOU com o erro idêntico — o
  `pg_dump` continuou mirando `db.uwmimcybutzjoaoqsooy.supabase.co`,
  prova de que o valor em vigor ainda é a string de conexão direta
  (a troca pelo pooler não chegou a valer). Como reconhecer a string
  certa antes de salvar: ela contém `pooler.supabase.com` e o usuário é
  `postgres.uwmimcybutzjoaoqsooy`; a errada contém
  `db.uwmimcybutzjoaoqsooy.supabase.co`. Execução nº 19 (05/12 21:49):
  a rede resolveu — conectou em `aws-0-sa-east-1.pooler.supabase.com`
  (IPv4, porta 5432) — mas falhou na autenticação:
  `password authentication failed for user "postgres"`. O log mostra o
  usuário como só `postgres`, sem a ref do projeto: no pooler o usuário
  tem que ser `postgres.uwmimcybutzjoaoqsooy`, e a senha é a senha do
  BANCO (não a da conta Supabase, não uma API key). Correção: ajustar
  usuário e senha na string e rodar de novo. Execução nº 20
  (05/12 22:26): com a string do diálogo Connect (usuário com a ref),
  o erro de autenticação persistiu — o pooler repassa o usuário ao
  Postgres sem o sufixo da ref, então o log mostrar "postgres" é
  normal; o que está provado é que **a senha foi rejeitada** (errada,
  antiga ou com caracteres especiais sem percent-encoding).
  Correção definitiva: redefinir a senha do banco usando só letras e
  números, salvar a nova no gerenciador de senhas do Vinny, montar a
  string com ela e atualizar o segredo.
- **Ordem de trabalho definida pelo Vinny em 05/12/2026:**
  1º backup → 2º merge do PR #1 → 3º lançamentos pendentes.
- Dados de produção já corrigidos em 04/12 (ver log). Faltam lançamentos
  de dezembro a partir de 04/12 (ver pendências).
- Pendências conhecidas fora desta fila:
  - Meta de peso no Painel desatualizada: mostra 96 kg; o correto é
    100 kg com menos de 10% de gordura corporal.
  - Meta Reserva Financeira com unidade errada: está R$; o correto é €
    (meta €5.000 até dez/2027).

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
AGUARDANDO MERGE — é o 2º item da fila atual.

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
Status: NA FILA — 3º item da ordem atual.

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

### 2026-12-05 — Criar este arquivo (ai_memory.md)
Pedido: registrar tudo o que foi e vier a ser pedido no projeto, e
tornar a leitura deste arquivo obrigatória antes de qualquer ação.
Status: FEITO em 05/12/2026. Todo pedido novo do Vinny neste projeto
deve ser acrescentado ao log acima, com data e status.
