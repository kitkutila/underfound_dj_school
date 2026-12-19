-- Смена Telegram у профиля + кто отменил сертификат (резидент или администрация)
alter table school.certificates add column if not exists cancelled_by uuid;

create or replace function school.relink_telegram(p_code text, p_tg bigint, p_username text, p_first text, p_last text)
returns jsonb language plpgsql set search_path to '' as $$
declare card school.users; ex school.users; had boolean; merged boolean := false;
begin
  select * into card from school.users where link_code = lower(btrim(p_code)) for update;
  if not found then return jsonb_build_object('status', 'invalid'); end if;
  if card.tg_id = p_tg then
    update school.users set link_code = null where id = card.id;
    return jsonb_build_object('status', 'already');
  end if;
  had := card.tg_id is not null;
  select * into ex from school.users where tg_id = p_tg and id <> card.id;
  if found then
    merged := true;
    if had then update school.users set tg_id = null, username = null where id = card.id; end if;
    perform school.merge_users(card.id, ex.id);
  else
    update school.users set tg_id = p_tg, username = p_username,
      first_name = coalesce(first_name, p_first), last_name = coalesce(last_name, p_last)
    where id = card.id;
  end if;
  update school.users set link_code = null where id = card.id;
  select * into card from school.users where id = card.id;
  return jsonb_build_object('status', case when had then 'changed' else 'linked' end, 'user_id', card.id, 'first_name', card.first_name, 'merged', merged);
end $$;
