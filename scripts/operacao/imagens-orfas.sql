-- Relatório de imagens no Storage sem nenhum registro que aponte para elas. SÓ LEITURA: não apaga nada.
--
--   psql "$DATABASE_URL" -X -f scripts/operacao/imagens-orfas.sql
--
-- Antes de qualquer limpeza (decisão à parte): conferir a lista, porque um envio em andamento aparece aqui por
-- alguns segundos, e apagar sempre pela API do Storage, nunca direto na tabela.

begin transaction read only;

with referenciados as (
  select logo_path as caminho from public.restaurants where logo_path is not null
  union select cover_path from public.restaurants where cover_path is not null
  union select storage_path from public.product_images
  union select image_path from public.combos where image_path is not null
)
select o.name as arquivo,
       split_part(o.name, '/', 1) as loja,
       (o.metadata ->> 'size')::bigint as bytes,
       o.created_at as enviado_em
  from storage.objects o
 where o.bucket_id = 'restaurant-assets'
   and not exists (select 1 from referenciados r where r.caminho = o.name)
   and not exists (select 1 from public.products p where p.image_url is not null and position(o.name in p.image_url) > 0)
 order by o.created_at;

rollback;
