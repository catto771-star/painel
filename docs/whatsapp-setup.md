# Setup do Agente Autônomo no WhatsApp (Custo Zero)

Este guia conecta o **assistente autônomo do Painel** ao seu WhatsApp usando a **WhatsApp Cloud API oficial da Meta** + **Groq Whisper** (áudio), rodando 100% em Supabase Edge Functions — sem precisar de VPS ou servidor 24h.

## Custo
- **Conversas iniciadas por você (janela de 24h):** **gratuitas e ilimitadas** na Meta Cloud API.
- **Mensagens proativas (briefings e lembretes):** o Painel só envia automaticamente dentro da janela gratuita de 24h após sua última mensagem — mantendo custo **R$ 0**.
- **Transcrição de áudios (Groq Whisper):** plano gratuito generoso em [console.groq.com](https://console.groq.com).
- **Supabase Edge Functions:** incluído no plano gratuito do Supabase.

---

## Passo 1 — Criar o app gratuito na Meta for Developers
1. Acesse [developers.facebook.com](https://developers.facebook.com/) e crie um app do tipo **Business**.
2. Adicione o produto **WhatsApp** ao app.
3. Em **WhatsApp → API Setup**:
   - Copie o **Phone Number ID** (`WHATSAPP_PHONE_NUMBER_ID`).
   - Copie o **Access Token** (`WHATSAPP_ACCESS_TOKEN`). *(Para uso definitivo sem expirar em 24h, crie um System User em Business Settings → Users → System Users com permissão `whatsapp_business_messaging` e gere um token permanente.)*
   - Em **To**, adicione seu número pessoal de WhatsApp para testes (se estiver usando o número de teste gratuito da Meta).
4. Em **App Settings → Basic**:
   - Copie o **App Secret** (`WHATSAPP_APP_SECRET`) — usado para validar a assinatura HMAC-SHA256 de cada mensagem recebida.

---

## Passo 2 — (Opcional) Chave gratuita do Groq para áudios
1. Crie uma conta gratuita em [console.groq.com](https://console.groq.com).
2. Gere uma API Key (`GROQ_API_KEY`).

---

## Passo 3 — Aplicar a migração e publicar a Edge Function no Supabase

No diretório do projeto:

```bash
# 1. Aplicar a migração das tabelas whatsapp_links e whatsapp_inbound_log
supabase db push

# 2. Configurar os segredos no Supabase
supabase secrets set \
  WHATSAPP_ACCESS_TOKEN="EAAG..." \
  WHATSAPP_PHONE_NUMBER_ID="123456789012345" \
  WHATSAPP_APP_SECRET="seu_app_secret_da_meta" \
  WHATSAPP_VERIFY_TOKEN="crie_uma_senha_forte_aqui" \
  GROQ_API_KEY="gsk_..."

# 3. Publicar as Edge Functions (whatsapp + assistant + notify)
supabase functions deploy whatsapp --no-verify-jwt
supabase functions deploy assistant
supabase functions deploy notify
```

> **Importante:** `--no-verify-jwt` é obrigatório na função `whatsapp` porque os webhooks da Meta chegam sem JWT do Supabase (a segurança é garantida pela assinatura HMAC-SHA256 `X-Hub-Signature-256` e pela tabela `whatsapp_links`).

---

## Passo 4 — Configurar o Webhook na Meta
1. No painel da Meta, abra **WhatsApp → Configuration → Webhook**.
2. Em **Callback URL**, cole:
   ```
   https://<SEU-PROJECT-REF>.supabase.co/functions/v1/whatsapp
   ```
3. Em **Verify token**, cole o mesmo valor que você salvou em `WHATSAPP_VERIFY_TOKEN`.
4. Clique em **Verify and save**.
5. Em **Webhook fields**, clique em **Manage** e assine o campo **`messages`**.

---

## Passo 5 — Vincular seu número no Painel
1. Abra o Painel em **Configurações → Conectores → Agente Autônomo no WhatsApp**.
2. Informe seu número com DDI + DDD (ex.: `+55 11 99999-9999` ou `+353 83 123 4567`) e clique em **Salvar número**.
3. Clique em **Enviar mensagem de teste** ou mande um *"oi"* direto no WhatsApp do bot!

### Exemplos do que você pode mandar no WhatsApp
- *"Gastei 18,50 euros no almoço hoje no Revolut"*
- *"Adiciona tarefa revisar contrato amanhã às 10h"*
- *"Como está meu resumo financeiro e de hábitos hoje?"*
- Enviar uma **foto** de uma nota fiscal ou de um prato de comida
- Enviar um **áudio** ditando várias tarefas ou gastos de uma vez
