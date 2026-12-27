-- JON-118, controle 16: envio de imagem só pelo servidor.
--
-- ORDEM DE IMPLANTAÇÃO: entra em "restantes", DEPOIS do app novo no ar. O app antigo envia com a sessão do lojista;
-- o novo envia com a chave de servidor, depois de conferir o dono e reprocessar o arquivo, e funciona antes e depois.
-- Leitura pública, listagem pelos membros e remoção pelo OWNER não mudam.
-- Rollback: rollback/20270105000000_images_server_upload.down.sql (antes de voltar o app antigo).

drop policy if exists restaurant_assets_insert_owner on storage.objects;
drop policy if exists restaurant_assets_update_owner on storage.objects;
