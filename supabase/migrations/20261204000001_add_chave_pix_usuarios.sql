-- Usuarios.chave_pix: chave que o proprio profissional informa em Meus Dados, para entrar no
-- texto de cobranca. Texto livre e opcional. So adiciona a coluna (nada e reescrito nem
-- removido). O grant e por coluna porque o UPDATE de tabela foi revogado (20260827000001);
-- a policy "usuarios_self" continua limitando a linha ao proprio profissional (ou admin).
alter table "Usuarios" add column chave_pix text;
grant update (chave_pix) on "Usuarios" to authenticated;
