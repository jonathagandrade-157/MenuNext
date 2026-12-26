-- JON-31 / JON-27: convite de equipe.
--
-- 1. Quem cria a conta por um convite pendente, com o mesmo e-mail convidado, não informa CPF/CNPJ e não ganha
--    teste grátis: entra para a equipe de uma loja que já existe. Qualquer outro cadastro continua exigindo o
--    documento. Se depois essa pessoa abrir a própria loja, o primeiro passo pede o documento e só então libera o
--    teste grátis (set_document_for_user), com a mesma regra de um teste por CPF/CNPJ.
--
-- 2. Uma conta fica em uma loja só. Aceitar dois convites ao mesmo tempo, ou aceitar um enquanto cria a própria
--    loja, deixava a pessoa com dois vínculos, e o painel não abre nesse estado. As duas funções agora entram em
--    fila pelo usuário antes de conferir o vínculo.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_document text := nullif(regexp_replace(coalesce(new.raw_user_meta_data ->> 'document', ''), '\D', '', 'g'), '');
  v_invite_hash text := new.raw_user_meta_data ->> 'invite_hash';
begin
  -- Quem decide é a linha do convite no banco (pendente, no prazo, mesmo e-mail): o que o cliente manda só prova
  -- que conhece o código. Vai o SHA-256, porque os metadados do cadastro ficam gravados na conta.
  if v_invite_hash is not null and exists (
    select 1 from public.restaurant_invites i
     where encode(sha256(convert_to(i.token::text, 'UTF8')), 'hex') = v_invite_hash
       and i.status = 'pending' and i.expires_at >= now() and i.email = lower(new.email)
  ) then
    insert into public.profiles (user_id, name, phone)
    values (new.id, coalesce(new.raw_user_meta_data ->> 'name', ''), new.raw_user_meta_data ->> 'phone')
    on conflict (user_id) do nothing;
    return new;
  end if;

  if v_document is null or not public.is_valid_document(v_document) then
    raise exception 'document_required' using errcode = '22023';
  end if;

  insert into public.profiles (user_id, name, phone, document, trial_started_at, trial_ends_at, trial_status)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'name', ''),
    new.raw_user_meta_data ->> 'phone',
    v_document,
    now(),
    now() + interval '30 days',
    'active'
  )
  on conflict (user_id) do nothing;
  return new;
end;
$function$;

create or replace function public.create_restaurant(p_name text, p_slug text)
returns public.restaurants
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_user_id uuid := auth.uid();
  v_restaurant public.restaurants;
  v_existing_restaurant_id uuid;
  v_slug text := lower(trim(p_slug));
begin
  if v_user_id is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'invalid_name' using errcode = '22023';
  end if;

  if v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(v_slug) < 3 then
    raise exception 'invalid_slug' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('restaurant_members:' || v_user_id, 0));

  select rm.restaurant_id into v_existing_restaurant_id
  from public.restaurant_members rm
  where rm.user_id = v_user_id
  limit 1;

  if v_existing_restaurant_id is not null then
    select * into v_restaurant from public.restaurants where id = v_existing_restaurant_id;
    return v_restaurant;
  end if;

  insert into public.restaurants (name, slug)
  values (trim(p_name), v_slug)
  returning * into v_restaurant;

  insert into public.restaurant_members (restaurant_id, user_id, role)
  values (v_restaurant.id, v_user_id, 'OWNER');

  insert into public.onboarding_progress (restaurant_id, current_step, completed_steps)
  values (v_restaurant.id, 1, '{}');

  return v_restaurant;
exception
  when unique_violation then
    raise exception 'slug_taken' using errcode = '23505';
end;
$function$;

create or replace function public.accept_restaurant_invite(p_token uuid)
returns public.restaurant_members
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_invite public.restaurant_invites;
  v_caller_email text;
  v_member public.restaurant_members;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('restaurant_members:' || auth.uid(), 0));

  select * into v_invite from public.restaurant_invites where token = p_token for update;

  if v_invite.id is null then
    raise exception 'invite_not_found' using errcode = '22023';
  end if;

  if v_invite.status = 'accepted' then
    raise exception 'invite_already_used' using errcode = '22023';
  end if;

  if v_invite.status = 'revoked' then
    raise exception 'invite_revoked' using errcode = '22023';
  end if;

  if v_invite.status <> 'pending' or v_invite.expires_at < now() then
    raise exception 'invite_expired' using errcode = '22023';
  end if;

  select lower(email) into v_caller_email from auth.users where id = auth.uid();

  if v_caller_email is distinct from v_invite.email then
    raise exception 'email_mismatch' using errcode = '42501';
  end if;

  if exists (select 1 from public.restaurant_members where user_id = auth.uid()) then
    raise exception 'already_has_restaurant' using errcode = '23505';
  end if;

  insert into public.restaurant_members (restaurant_id, user_id, role)
  values (v_invite.restaurant_id, auth.uid(), v_invite.role)
  returning * into v_member;

  update public.restaurant_invites set
    status = 'accepted',
    accepted_at = now(),
    accepted_by = auth.uid()
  where id = v_invite.id;

  return v_member;
end;
$function$;

-- Documento informado depois do cadastro, por quem ainda não tem loja. Só o servidor do app chama (depois do
-- limite de tentativas): a resposta revela se o documento já foi usado, como is_document_eligible.
create or replace function public.set_document_for_user(p_user_id uuid, p_document text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_document text := regexp_replace(coalesce(p_document, ''), '\D', '', 'g');
begin
  if not public.is_valid_document(v_document) then
    raise exception 'invalid_document' using errcode = '22023';
  end if;

  update public.profiles p set
    document = v_document,
    trial_started_at = now(),
    trial_ends_at = now() + interval '30 days',
    trial_status = 'active'
  where p.user_id = p_user_id and p.document is null and p.trial_started_at is null
    and not exists (select 1 from public.restaurant_members m where m.user_id = p_user_id);

  if not found then
    raise exception 'document_already_set' using errcode = '22023';
  end if;
exception
  when unique_violation then
    raise exception 'document_in_use' using errcode = '23505';
end;
$function$;

revoke all on function public.set_document_for_user(uuid, text) from public, anon, authenticated;
grant execute on function public.set_document_for_user(uuid, text) to service_role;
