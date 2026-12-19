-- Профиль: подтверждённая почта. Подтверждение хранится в core.identities.verified_at (kind = 'email'),
-- поэтому merge_users его переносит сам. Применено через apply_migration в проект EVENT_PROJECT.

-- Состояние контактов человека для экрана «Профиль»
create or replace function school.contact_state(p_user uuid) returns jsonb
language sql stable set search_path to '' as $$
  select jsonb_build_object('email_verified', coalesce((
    select i.verified_at is not null
    from school.users u join core.identities i on i.kind = 'email' and i.value = lower(u.email)
    where u.id = p_user), false));
$$;

-- Привязка почты к профилю вошедшего человека: код из письма (тот же login_codes), без создания пользователя и сессии.
-- Если эта почта уже есть у другой карточки — карточки объединяются (оставляем карточку человека, который вошёл).
create or replace function school.email_attach_verify(p_user uuid, p_email text, p_code text) returns jsonb
language plpgsql set search_path to '' as $$
declare e text := lower(btrim(coalesce(p_email, ''))); r school.login_codes; cur school.users; oth school.users; merged boolean := false;
begin
  select * into cur from school.users where id = p_user for update;
  if not found then return jsonb_build_object('status', 'nouser'); end if;
  select * into r from school.login_codes
   where email = e and used_at is null and expires_at > now()
   order by created_at desc limit 1 for update;
  if not found then return jsonb_build_object('status', 'expired'); end if;
  if r.attempts >= 5 then return jsonb_build_object('status', 'locked'); end if;
  if r.code_hash <> encode(extensions.digest(regexp_replace(coalesce(p_code, ''), '\D', '', 'g') || ':' || e, 'sha256'), 'hex') then
    update school.login_codes set attempts = attempts + 1 where id = r.id;
    return jsonb_build_object('status', 'wrong', 'left', 4 - r.attempts);
  end if;
  update school.login_codes set used_at = now() where id = r.id;
  select * into oth from school.users where lower(email) = e and id <> p_user;
  if found then
    if cur.tg_id is not null and oth.tg_id is not null then
      return jsonb_build_object('status', 'conflict', 'message', 'Эта почта уже привязана к другому профилю с Telegram. Напишите менеджеру — объединим вручную.');
    end if;
    if cur.email is not null and lower(cur.email) <> e then
      return jsonb_build_object('status', 'conflict', 'message', 'Эта почта уже привязана к другому профилю. Напишите менеджеру — объединим вручную.');
    end if;
    begin
      perform school.merge_users(p_user, oth.id);
      merged := true;
    exception when others then
      return jsonb_build_object('status', 'conflict', 'message', sqlerrm);
    end;
  else
    update school.users set email = e where id = p_user;
  end if;
  insert into core.identities (person_id, kind, value, verified_at)
  select person_id, 'email', e, now() from school.users where id = p_user
  on conflict (kind, value) do update set verified_at = coalesce(core.identities.verified_at, excluded.verified_at);
  return jsonb_build_object('status', 'ok', 'email', e, 'merged', merged);
end $$;

-- Вход по коду теперь тоже подтверждает почту
create or replace function school.login_code_verify(p_email text, p_code text) returns jsonb
language plpgsql set search_path to '' as $$
declare e text := lower(btrim(coalesce(p_email, ''))); r school.login_codes; u uuid; made boolean := false;
begin
  select * into r from school.login_codes
   where email = e and used_at is null and expires_at > now()
   order by created_at desc limit 1 for update;
  if not found then return jsonb_build_object('status', 'expired'); end if;
  if r.attempts >= 5 then return jsonb_build_object('status', 'locked'); end if;
  if r.code_hash <> encode(extensions.digest(regexp_replace(coalesce(p_code, ''), '\D', '', 'g') || ':' || e, 'sha256'), 'hex') then
    update school.login_codes set attempts = attempts + 1 where id = r.id;
    return jsonb_build_object('status', 'wrong', 'left', 4 - r.attempts);
  end if;
  update school.login_codes set used_at = now() where id = r.id;
  select id into u from school.users where lower(email) = e;
  if u is null then
    insert into school.users (email, roles) values (e, '{}') returning id into u;
    made := true;
  end if;
  insert into core.identities (person_id, kind, value, verified_at)
  select person_id, 'email', e, now() from school.users where id = u
  on conflict (kind, value) do update set verified_at = coalesce(core.identities.verified_at, excluded.verified_at);
  return jsonb_build_object('status', 'ok', 'user_id', u, 'created', made);
end $$;

-- Уже входившие по коду: почта подтверждена
update core.identities i set verified_at = now()
where i.kind = 'email' and i.verified_at is null
  and exists (select 1 from school.login_codes c where c.email = i.value and c.used_at is not null);
