-- JON-199: cardápio por planilha — grava de uma vez o que ainda não existe na loja.
--
-- PENDENTE: não aplicada em produção. Ordem: este arquivo antes do app novo (sem ele, a tela avisa que a
-- importação não está disponível). Rollback: supabase/pending/rollback/20261227000000_menu_import.down.sql.
--
-- Só cria; nunca altera nem apaga o que já existe. menu_import_keys guarda o nome com que cada produto veio da
-- planilha, para que renomear ou mudar de categoria no painel não faça o reenvio criar outro.

create table public.menu_import_keys (
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  import_key text not null,
  product_id uuid not null references public.products (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (restaurant_id, import_key)
);
create index menu_import_keys_product_idx on public.menu_import_keys (product_id);
alter table public.menu_import_keys enable row level security;
revoke all on public.menu_import_keys from public, anon, authenticated;

-- Comparação de nomes: sem diferença de maiúsculas nem de espaços repetidos.
create or replace function public._menu_key(p_name text)
returns text
language sql
immutable
set search_path to 'public'
as $$ select lower(btrim(regexp_replace(p_name, '\s+', ' ', 'g'))) $$;
revoke all on function public._menu_key(text) from public, anon, authenticated;

-- p_products: [{line, category, name, description, price, groups: [{name, items: [{name, price}]}]}]
-- p_dry_run: faz tudo e desfaz, devolvendo o que faria (é a prévia da tela, pela mesma regra da gravação).
create or replace function public.import_menu(p_restaurant_id uuid, p_products jsonb, p_dry_run boolean default true)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_item jsonb;
  v_group jsonb;
  v_category text;
  v_name text;
  v_group_name text;
  v_key text;
  v_category_id uuid;
  v_product_id uuid;
  v_group_id uuid;
  v_items integer;
  v_position integer;
  v_order integer;
  v_new_groups uuid[] := '{}';
  v_reused text[] := '{}';
  v_missing jsonb := '[]';
  v_incomplete boolean;
  v_created jsonb := '[]';
  v_existing jsonb := '[]';
  v_categories integer := 0;
  v_groups integer := 0;
  v_addons integer := 0;
begin
  if not public.is_restaurant_owner(p_restaurant_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_products is null or jsonb_typeof(p_products) <> 'array' or jsonb_array_length(p_products) > 1000 then
    raise exception 'invalid_menu' using errcode = '22023';
  end if;
  -- dois cliques (ou duas abas) ao mesmo tempo: o segundo espera e encontra tudo criado
  perform pg_advisory_xact_lock(hashtextextended('import_menu:' || p_restaurant_id::text, 0));

  begin
    for v_item in select value from jsonb_array_elements(p_products) loop
      v_category := btrim(v_item->>'category');
      v_name := btrim(v_item->>'name');
      v_key := public._menu_key(v_category) || chr(10) || public._menu_key(v_name);

      select product_id into v_product_id from public.menu_import_keys
       where restaurant_id = p_restaurant_id and import_key = v_key;
      if v_product_id is null then
        select p.id into v_product_id
          from public.products p join public.categories c on c.id = p.category_id
         where p.restaurant_id = p_restaurant_id and public._menu_key(p.name) = public._menu_key(v_name) and public._menu_key(c.name) = public._menu_key(v_category)
         limit 1;
      end if;
      if v_product_id is not null then
        v_existing := v_existing || jsonb_build_object('line', v_item->'line', 'category', v_category, 'name', v_name);
        continue;
      end if;

      -- grupo citado sem lista e que a loja não tem: o produto fica inteiro de fora. Se entrasse sem os adicionais, o
      -- reenvio o trataria como existente e nunca o completaria.
      v_incomplete := false;
      for v_group_name in
        select btrim(g.value->>'name') from jsonb_array_elements(coalesce(v_item->'groups', '[]')) g
         where jsonb_array_length(coalesce(g.value->'items', '[]')) = 0
      loop
        if not exists (select 1 from public.addon_groups
                        where restaurant_id = p_restaurant_id and public._menu_key(name) = public._menu_key(v_group_name)) then
          v_missing := v_missing || jsonb_build_object('line', v_item->'line', 'name', v_name, 'group', v_group_name);
          v_incomplete := true;
        end if;
      end loop;
      continue when v_incomplete;

      select id into v_category_id from public.categories
       where restaurant_id = p_restaurant_id and public._menu_key(name) = public._menu_key(v_category)
       order by display_order limit 1;
      if v_category_id is null then
        select coalesce(max(display_order), 0) + 1 into v_order from public.categories where restaurant_id = p_restaurant_id;
        insert into public.categories (restaurant_id, name, display_order)
        values (p_restaurant_id, v_category, v_order) returning id into v_category_id;
        v_categories := v_categories + 1;
      end if;

      select coalesce(max(display_order), 0) + 1 into v_order from public.products where category_id = v_category_id;
      insert into public.products (restaurant_id, category_id, name, description, price, is_available, display_order)
      values (p_restaurant_id, v_category_id, v_name, nullif(btrim(coalesce(v_item->>'description', '')), ''),
              (v_item->>'price')::numeric, true, v_order)
      returning id into v_product_id;
      insert into public.menu_import_keys (restaurant_id, import_key, product_id) values (p_restaurant_id, v_key, v_product_id);
      v_created := v_created || jsonb_build_object('line', v_item->'line', 'category', v_category, 'name', v_name,
                                                   'price', (v_item->>'price')::numeric);

      v_position := 0;
      for v_group in select value from jsonb_array_elements(coalesce(v_item->'groups', '[]')) loop
        v_group_name := btrim(v_group->>'name');
        v_items := jsonb_array_length(coalesce(v_group->'items', '[]'));
        select id into v_group_id from public.addon_groups
         where restaurant_id = p_restaurant_id and public._menu_key(name) = public._menu_key(v_group_name)
         order by created_at, display_order limit 1;
        if v_group_id is null then
          select coalesce(max(display_order), 0) + 1 into v_order from public.addon_groups where restaurant_id = p_restaurant_id;
          insert into public.addon_groups (restaurant_id, name, min_selections, max_selections, is_required, display_order)
          values (p_restaurant_id, v_group_name, 0, least(v_items, 20), false, v_order) returning id into v_group_id;
          insert into public.addons (restaurant_id, addon_group_id, name, price, display_order)
          select p_restaurant_id, v_group_id, btrim(a.value->>'name'), (a.value->>'price')::numeric, a.ordinality
            from jsonb_array_elements(v_group->'items') with ordinality a;
          v_new_groups := v_new_groups || v_group_id;
          v_groups := v_groups + 1;
          v_addons := v_addons + v_items;
        elsif not v_group_id = any (v_new_groups) and not v_group_name = any (v_reused) then
          v_reused := v_reused || v_group_name;
        end if;
        v_position := v_position + 1;
        insert into public.product_addon_groups (restaurant_id, product_id, addon_group_id, display_order)
        values (p_restaurant_id, v_product_id, v_group_id, v_position)
        on conflict (product_id, addon_group_id) do nothing;
      end loop;
    end loop;

    if p_dry_run then
      raise exception using errcode = 'MN001';
    end if;
  exception when sqlstate 'MN001' then
    null; -- ensaio: o que foi gravado neste bloco já foi desfeito; as contagens ficam nas variáveis
  end;

  return jsonb_build_object('created', v_created, 'existing', v_existing, 'categories', v_categories, 'groups', v_groups,
                            'addons', v_addons, 'reused_groups', to_jsonb(v_reused), 'missing_groups', v_missing);
end;
$$;
revoke all on function public.import_menu(uuid, jsonb, boolean) from public, anon;
grant execute on function public.import_menu(uuid, jsonb, boolean) to authenticated;
