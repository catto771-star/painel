-- Personalidade estruturada do assistente (identidade, tom de voz, princípios, regras e evolução).
ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS assistant_persona jsonb DEFAULT NULL;
