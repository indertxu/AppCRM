-- 223 · Bridge: the team sets a client person's password from Clients › Bridge (Enterprise, 2026-12-22).
-- Same rules as bridge_set_password (min 10 characters, bcrypt); clears any pending invite link,
-- unlocks the account and signs that person out everywhere (their old password stops working).
create or replace function public.bridge_team_set_password(p_user uuid, p_password text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not exists (select 1 from bridge_users where id = p_user and tenant_id = current_tenant()) then
    return jsonb_build_object('error', 'not_found');
  end if;
  if length(coalesce(p_password, '')) < 10 then return jsonb_build_object('error', 'short'); end if;
  insert into bridge_secrets (user_id, pass_hash) values (p_user, extensions.crypt(p_password, extensions.gen_salt('bf', 10)))
    on conflict (user_id) do update set pass_hash = excluded.pass_hash, invite_hash = null, invite_expires = null, failed = 0, locked_until = null;
  update bridge_users set has_password = true where id = p_user;
  delete from bridge_sessions where user_id = p_user;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.bridge_team_set_password(uuid, text) from public, anon;
grant execute on function public.bridge_team_set_password(uuid, text) to authenticated;
