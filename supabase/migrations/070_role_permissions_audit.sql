-- ============================================================
-- 070: role permissions and the activity log
--
-- Who sees what (visibility) and who can do what (actions), per role.
-- Mirrors src/lib/auth/permissions.ts; keep the two in step.
--
--   owner  everything (WhatsApp link, AI key, API keys, the account)
--   admin  everything but API keys, the AI key, WhatsApp setup and
--          the account; manages only agents and viewers
--   agent  works their own chats and the contacts, deals and clients
--          that come from them; no broadcasts, automations, flows,
--          workspace settings or activity log
--   viewer reads chats, contacts, deals and clients; changes nothing
--
-- Plus an append-only audit_log written by triggers in the same
-- transaction as the change.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Helpers
-- ------------------------------------------------------------

-- The caller's role in an account, or NULL when not a member.
CREATE OR REPLACE FUNCTION public.member_role(target_account_id UUID)
RETURNS account_role_enum
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.account_role
  FROM profiles p
  WHERE p.user_id = auth.uid()
    AND p.account_id = target_account_id;
$$;

-- An agent "has" a contact when they created it, or it is linked to a
-- chat assigned to them, a deal of theirs or a client they coach.
CREATE OR REPLACE FUNCTION public.agent_has_contact(
  p_contact_id UUID,
  p_creator UUID,
  p_uid UUID
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_uid IS NOT NULL AND (
    p_creator = p_uid
    OR EXISTS (
      SELECT 1 FROM conversations c
      WHERE c.contact_id = p_contact_id AND c.assigned_agent_id = p_uid
    )
    OR EXISTS (
      SELECT 1 FROM deals d
      WHERE d.contact_id = p_contact_id
        AND (d.assigned_to = p_uid OR d.user_id = p_uid)
    )
    OR EXISTS (
      SELECT 1 FROM coaching_clients cc
      WHERE cc.contact_id = p_contact_id AND cc.coach_user_id = p_uid
    )
  );
$$;

-- Row check for contacts: owners, admins and viewers see every
-- contact; agents see the ones they have (above).
CREATE OR REPLACE FUNCTION public.can_view_contact_row(
  target_account_id UUID,
  p_contact_id UUID,
  p_creator UUID
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = target_account_id
      AND (
        p.account_role IN ('owner', 'admin', 'viewer')
        OR (p.account_role = 'agent'
            AND public.agent_has_contact(p_contact_id, p_creator, p.user_id))
      )
  );
$$;

ALTER FUNCTION public.member_role(UUID) OWNER TO postgres;
ALTER FUNCTION public.agent_has_contact(UUID, UUID, UUID) OWNER TO postgres;
ALTER FUNCTION public.can_view_contact_row(UUID, UUID, UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.member_role(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.agent_has_contact(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.can_view_contact_row(UUID, UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.member_role(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.agent_has_contact(UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.can_view_contact_row(UUID, UUID, UUID) TO authenticated, service_role;

-- Viewers now read every chat (read-only); agents still see only the
-- chats assigned to them. Working a chat is unchanged.
CREATE OR REPLACE FUNCTION public.can_view_conversation(
  target_account_id UUID,
  assignee UUID
) RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = target_account_id
      AND (
        p.account_role IN ('owner', 'admin', 'viewer')
        OR (assignee IS NOT NULL AND assignee = p.user_id)
      )
  );
$$;

-- ------------------------------------------------------------
-- 2. Contacts and what hangs off them
-- ------------------------------------------------------------

DROP POLICY IF EXISTS contacts_select ON contacts;
DROP POLICY IF EXISTS contacts_insert ON contacts;
DROP POLICY IF EXISTS contacts_update ON contacts;
DROP POLICY IF EXISTS contacts_delete ON contacts;
CREATE POLICY contacts_select ON contacts FOR SELECT
  USING (can_view_contact_row(account_id, id, user_id));
-- Agents add contacts as themselves, so the new row is theirs.
CREATE POLICY contacts_insert ON contacts FOR INSERT
  WITH CHECK (
    is_account_member(account_id, 'admin')
    OR (is_account_member(account_id, 'agent') AND user_id = auth.uid())
  );
CREATE POLICY contacts_update ON contacts FOR UPDATE
  USING (is_account_member(account_id, 'agent') AND can_view_contact_row(account_id, id, user_id))
  WITH CHECK (is_account_member(account_id, 'agent') AND can_view_contact_row(account_id, id, user_id));
CREATE POLICY contacts_delete ON contacts FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- Child rows follow the contact: visible when the contact is visible
-- to the caller (contacts' own policy filters the subquery), writable
-- by agents and up on contacts they can see.
DROP POLICY IF EXISTS contact_tags_select ON contact_tags;
DROP POLICY IF EXISTS contact_tags_modify ON contact_tags;
CREATE POLICY contact_tags_select ON contact_tags FOR SELECT USING (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_tags.contact_id)
);
CREATE POLICY contact_tags_modify ON contact_tags FOR ALL USING (
  EXISTS (SELECT 1 FROM contacts c
          WHERE c.id = contact_tags.contact_id AND is_account_member(c.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM contacts c
          WHERE c.id = contact_tags.contact_id AND is_account_member(c.account_id, 'agent'))
);

DROP POLICY IF EXISTS contact_custom_values_select ON contact_custom_values;
DROP POLICY IF EXISTS contact_custom_values_modify ON contact_custom_values;
CREATE POLICY contact_custom_values_select ON contact_custom_values FOR SELECT USING (
  EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_custom_values.contact_id)
);
CREATE POLICY contact_custom_values_modify ON contact_custom_values FOR ALL USING (
  EXISTS (SELECT 1 FROM contacts c
          WHERE c.id = contact_custom_values.contact_id AND is_account_member(c.account_id, 'agent'))
) WITH CHECK (
  EXISTS (SELECT 1 FROM contacts c
          WHERE c.id = contact_custom_values.contact_id AND is_account_member(c.account_id, 'agent'))
);

DROP POLICY IF EXISTS contact_notes_select ON contact_notes;
DROP POLICY IF EXISTS contact_notes_insert ON contact_notes;
DROP POLICY IF EXISTS contact_notes_update ON contact_notes;
DROP POLICY IF EXISTS contact_notes_delete ON contact_notes;
CREATE POLICY contact_notes_select ON contact_notes FOR SELECT USING (
  is_account_member(account_id)
  AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_notes.contact_id)
);
CREATE POLICY contact_notes_insert ON contact_notes FOR INSERT WITH CHECK (
  is_account_member(account_id, 'agent')
  AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_notes.contact_id)
);
CREATE POLICY contact_notes_update ON contact_notes FOR UPDATE USING (
  is_account_member(account_id, 'agent')
  AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_notes.contact_id)
);
CREATE POLICY contact_notes_delete ON contact_notes FOR DELETE USING (
  is_account_member(account_id, 'agent')
  AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = contact_notes.contact_id)
);

DROP POLICY IF EXISTS ad_referrals_select ON ad_referrals;
CREATE POLICY ad_referrals_select ON ad_referrals FOR SELECT USING (
  member_role(account_id) IN ('owner', 'admin', 'viewer')
  OR (member_role(account_id) = 'agent'
      AND contact_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = ad_referrals.contact_id))
);

-- Deals: agents see and change their own deals and deals on contacts
-- they have; only owners and admins delete.
DROP POLICY IF EXISTS deals_select ON deals;
DROP POLICY IF EXISTS deals_insert ON deals;
DROP POLICY IF EXISTS deals_update ON deals;
DROP POLICY IF EXISTS deals_delete ON deals;
CREATE POLICY deals_select ON deals FOR SELECT USING (
  member_role(account_id) IN ('owner', 'admin', 'viewer')
  OR (member_role(account_id) = 'agent' AND (
        assigned_to = auth.uid() OR user_id = auth.uid()
        OR (contact_id IS NOT NULL
            AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = deals.contact_id))))
);
CREATE POLICY deals_insert ON deals FOR INSERT WITH CHECK (
  is_account_member(account_id, 'admin')
  OR (member_role(account_id) = 'agent' AND (
        contact_id IS NULL
        OR EXISTS (SELECT 1 FROM contacts c WHERE c.id = deals.contact_id)))
);
CREATE POLICY deals_update ON deals FOR UPDATE USING (
  is_account_member(account_id, 'admin')
  OR (member_role(account_id) = 'agent' AND (
        assigned_to = auth.uid() OR user_id = auth.uid()
        OR (contact_id IS NOT NULL
            AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = deals.contact_id))))
) WITH CHECK (
  -- An agent may only point a deal at a contact they already have, so
  -- moving a deal can't open up someone else's contact.
  is_account_member(account_id, 'admin')
  OR (member_role(account_id) = 'agent' AND (
        contact_id IS NULL
        OR EXISTS (SELECT 1 FROM contacts c WHERE c.id = deals.contact_id)))
);
CREATE POLICY deals_delete ON deals FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- Coaching: agents see the clients they coach or whose contact they
-- have; check-ins, food logs and progress follow the client/contact.
DROP POLICY IF EXISTS coaching_clients_select ON coaching_clients;
DROP POLICY IF EXISTS coaching_clients_insert ON coaching_clients;
DROP POLICY IF EXISTS coaching_clients_update ON coaching_clients;
CREATE POLICY coaching_clients_select ON coaching_clients FOR SELECT USING (
  member_role(account_id) IN ('owner', 'admin', 'viewer')
  OR (member_role(account_id) = 'agent' AND (
        coach_user_id = auth.uid()
        OR EXISTS (SELECT 1 FROM contacts c WHERE c.id = coaching_clients.contact_id)))
);
CREATE POLICY coaching_clients_insert ON coaching_clients FOR INSERT WITH CHECK (
  is_account_member(account_id, 'admin')
  OR (member_role(account_id) = 'agent'
      AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = coaching_clients.contact_id))
);
CREATE POLICY coaching_clients_update ON coaching_clients FOR UPDATE USING (
  is_account_member(account_id, 'admin')
  OR (member_role(account_id) = 'agent' AND (
        coach_user_id = auth.uid()
        OR EXISTS (SELECT 1 FROM contacts c WHERE c.id = coaching_clients.contact_id)))
) WITH CHECK (
  -- Same rule: an agent can't move a client onto a contact they don't have.
  is_account_member(account_id, 'admin')
  OR (member_role(account_id) = 'agent'
      AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = coaching_clients.contact_id))
);

DROP POLICY IF EXISTS checkin_submissions_select ON checkin_submissions;
DROP POLICY IF EXISTS checkin_submissions_insert ON checkin_submissions;
DROP POLICY IF EXISTS checkin_submissions_update ON checkin_submissions;
DROP POLICY IF EXISTS checkin_submissions_delete ON checkin_submissions;
CREATE POLICY checkin_submissions_select ON checkin_submissions FOR SELECT USING (
  is_account_member(account_id) AND EXISTS (SELECT 1 FROM coaching_clients cc WHERE cc.id = checkin_submissions.client_id)
);
CREATE POLICY checkin_submissions_insert ON checkin_submissions FOR INSERT WITH CHECK (
  is_account_member(account_id, 'agent') AND EXISTS (SELECT 1 FROM coaching_clients cc WHERE cc.id = checkin_submissions.client_id)
);
CREATE POLICY checkin_submissions_update ON checkin_submissions FOR UPDATE USING (
  is_account_member(account_id, 'agent') AND EXISTS (SELECT 1 FROM coaching_clients cc WHERE cc.id = checkin_submissions.client_id)
) WITH CHECK (
  is_account_member(account_id, 'agent') AND EXISTS (SELECT 1 FROM coaching_clients cc WHERE cc.id = checkin_submissions.client_id)
);
CREATE POLICY checkin_submissions_delete ON checkin_submissions FOR DELETE USING (
  is_account_member(account_id, 'admin') AND EXISTS (SELECT 1 FROM coaching_clients cc WHERE cc.id = checkin_submissions.client_id)
);

DROP POLICY IF EXISTS food_log_entries_select ON food_log_entries;
DROP POLICY IF EXISTS food_log_entries_insert ON food_log_entries;
DROP POLICY IF EXISTS food_log_entries_update ON food_log_entries;
DROP POLICY IF EXISTS food_log_entries_delete ON food_log_entries;
CREATE POLICY food_log_entries_select ON food_log_entries FOR SELECT USING (
  is_account_member(account_id) AND EXISTS (SELECT 1 FROM coaching_clients cc WHERE cc.id = food_log_entries.client_id)
);
CREATE POLICY food_log_entries_insert ON food_log_entries FOR INSERT WITH CHECK (
  is_account_member(account_id, 'agent') AND EXISTS (SELECT 1 FROM coaching_clients cc WHERE cc.id = food_log_entries.client_id)
);
CREATE POLICY food_log_entries_update ON food_log_entries FOR UPDATE USING (
  is_account_member(account_id, 'agent') AND EXISTS (SELECT 1 FROM coaching_clients cc WHERE cc.id = food_log_entries.client_id)
) WITH CHECK (
  is_account_member(account_id, 'agent') AND EXISTS (SELECT 1 FROM coaching_clients cc WHERE cc.id = food_log_entries.client_id)
);
CREATE POLICY food_log_entries_delete ON food_log_entries FOR DELETE USING (
  is_account_member(account_id, 'agent') AND EXISTS (SELECT 1 FROM coaching_clients cc WHERE cc.id = food_log_entries.client_id)
);

DROP POLICY IF EXISTS coach_progress_entries_select ON coach_progress_entries;
DROP POLICY IF EXISTS coach_progress_entries_insert ON coach_progress_entries;
DROP POLICY IF EXISTS coach_progress_entries_update ON coach_progress_entries;
DROP POLICY IF EXISTS coach_progress_entries_delete ON coach_progress_entries;
CREATE POLICY coach_progress_entries_select ON coach_progress_entries FOR SELECT USING (
  is_account_member(account_id) AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = coach_progress_entries.contact_id)
);
CREATE POLICY coach_progress_entries_insert ON coach_progress_entries FOR INSERT WITH CHECK (
  is_account_member(account_id, 'agent') AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = coach_progress_entries.contact_id)
);
CREATE POLICY coach_progress_entries_update ON coach_progress_entries FOR UPDATE USING (
  is_account_member(account_id, 'agent') AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = coach_progress_entries.contact_id)
) WITH CHECK (
  is_account_member(account_id, 'agent') AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = coach_progress_entries.contact_id)
);
CREATE POLICY coach_progress_entries_delete ON coach_progress_entries FOR DELETE USING (
  is_account_member(account_id, 'agent') AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = coach_progress_entries.contact_id)
);

DROP POLICY IF EXISTS coach_progress_media_select ON coach_progress_media;
DROP POLICY IF EXISTS coach_progress_media_insert ON coach_progress_media;
DROP POLICY IF EXISTS coach_progress_media_update ON coach_progress_media;
DROP POLICY IF EXISTS coach_progress_media_delete ON coach_progress_media;
CREATE POLICY coach_progress_media_select ON coach_progress_media FOR SELECT USING (
  is_account_member(account_id) AND EXISTS (SELECT 1 FROM coach_progress_entries e WHERE e.id = coach_progress_media.entry_id)
);
CREATE POLICY coach_progress_media_insert ON coach_progress_media FOR INSERT WITH CHECK (
  is_account_member(account_id, 'agent') AND EXISTS (SELECT 1 FROM coach_progress_entries e WHERE e.id = coach_progress_media.entry_id)
);
CREATE POLICY coach_progress_media_update ON coach_progress_media FOR UPDATE USING (
  is_account_member(account_id, 'agent') AND EXISTS (SELECT 1 FROM coach_progress_entries e WHERE e.id = coach_progress_media.entry_id)
) WITH CHECK (
  is_account_member(account_id, 'agent') AND EXISTS (SELECT 1 FROM coach_progress_entries e WHERE e.id = coach_progress_media.entry_id)
);
CREATE POLICY coach_progress_media_delete ON coach_progress_media FOR DELETE USING (
  is_account_member(account_id, 'agent') AND EXISTS (SELECT 1 FROM coach_progress_entries e WHERE e.id = coach_progress_media.entry_id)
);

-- ------------------------------------------------------------
-- 3. Marketing: broadcasts, automations and flows are owner/admin only
--    (hidden from agents and viewers, not just read-only)
-- ------------------------------------------------------------

DROP POLICY IF EXISTS broadcasts_select ON broadcasts;
DROP POLICY IF EXISTS broadcasts_insert ON broadcasts;
DROP POLICY IF EXISTS broadcasts_update ON broadcasts;
DROP POLICY IF EXISTS broadcasts_delete ON broadcasts;
CREATE POLICY broadcasts_select ON broadcasts FOR SELECT USING (is_account_member(account_id, 'admin'));
CREATE POLICY broadcasts_insert ON broadcasts FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY broadcasts_update ON broadcasts FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY broadcasts_delete ON broadcasts FOR DELETE USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS automations_select ON automations;
DROP POLICY IF EXISTS automations_insert ON automations;
DROP POLICY IF EXISTS automations_update ON automations;
DROP POLICY IF EXISTS automations_delete ON automations;
CREATE POLICY automations_select ON automations FOR SELECT USING (is_account_member(account_id, 'admin'));
CREATE POLICY automations_insert ON automations FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY automations_update ON automations FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY automations_delete ON automations FOR DELETE USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS flows_select ON flows;
DROP POLICY IF EXISTS flows_insert ON flows;
DROP POLICY IF EXISTS flows_update ON flows;
DROP POLICY IF EXISTS flows_delete ON flows;
CREATE POLICY flows_select ON flows FOR SELECT USING (is_account_member(account_id, 'admin'));
CREATE POLICY flows_insert ON flows FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY flows_update ON flows FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY flows_delete ON flows FOR DELETE USING (is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS broadcast_recipients_select ON broadcast_recipients;
DROP POLICY IF EXISTS broadcast_recipients_modify ON broadcast_recipients;
CREATE POLICY broadcast_recipients_select ON broadcast_recipients FOR SELECT USING (EXISTS (SELECT 1 FROM broadcasts b WHERE b.id = broadcast_recipients.broadcast_id AND is_account_member(b.account_id, 'admin')));
CREATE POLICY broadcast_recipients_modify ON broadcast_recipients FOR ALL USING (EXISTS (SELECT 1 FROM broadcasts b WHERE b.id = broadcast_recipients.broadcast_id AND is_account_member(b.account_id, 'admin'))) WITH CHECK (EXISTS (SELECT 1 FROM broadcasts b WHERE b.id = broadcast_recipients.broadcast_id AND is_account_member(b.account_id, 'admin')));

DROP POLICY IF EXISTS automation_steps_select ON automation_steps;
DROP POLICY IF EXISTS automation_steps_modify ON automation_steps;
CREATE POLICY automation_steps_select ON automation_steps FOR SELECT USING (EXISTS (SELECT 1 FROM automations a WHERE a.id = automation_steps.automation_id AND is_account_member(a.account_id, 'admin')));
CREATE POLICY automation_steps_modify ON automation_steps FOR ALL USING (EXISTS (SELECT 1 FROM automations a WHERE a.id = automation_steps.automation_id AND is_account_member(a.account_id, 'admin'))) WITH CHECK (EXISTS (SELECT 1 FROM automations a WHERE a.id = automation_steps.automation_id AND is_account_member(a.account_id, 'admin')));

DROP POLICY IF EXISTS flow_nodes_select ON flow_nodes;
DROP POLICY IF EXISTS flow_nodes_modify ON flow_nodes;
CREATE POLICY flow_nodes_select ON flow_nodes FOR SELECT USING (EXISTS (SELECT 1 FROM flows f WHERE f.id = flow_nodes.flow_id AND is_account_member(f.account_id, 'admin')));
CREATE POLICY flow_nodes_modify ON flow_nodes FOR ALL USING (EXISTS (SELECT 1 FROM flows f WHERE f.id = flow_nodes.flow_id AND is_account_member(f.account_id, 'admin'))) WITH CHECK (EXISTS (SELECT 1 FROM flows f WHERE f.id = flow_nodes.flow_id AND is_account_member(f.account_id, 'admin')));

DROP POLICY IF EXISTS automation_logs_select ON automation_logs;
CREATE POLICY automation_logs_select ON automation_logs FOR SELECT USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS flow_runs_select ON flow_runs;
CREATE POLICY flow_runs_select ON flow_runs FOR SELECT USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS flow_run_events_select ON flow_run_events;
CREATE POLICY flow_run_events_select ON flow_run_events FOR SELECT USING (
  EXISTS (SELECT 1 FROM flow_runs r WHERE r.id = flow_run_events.flow_run_id AND is_account_member(r.account_id, 'admin'))
);

-- Templates and quick replies: agents use them inside chats, so they
-- can read them; only owners and admins change them. Viewers don't
-- reply, so they don't read them.
DROP POLICY IF EXISTS message_templates_select ON message_templates;
CREATE POLICY message_templates_select ON message_templates FOR SELECT USING (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS quick_replies_select ON quick_replies;
DROP POLICY IF EXISTS quick_replies_insert ON quick_replies;
DROP POLICY IF EXISTS quick_replies_update ON quick_replies;
DROP POLICY IF EXISTS quick_replies_delete ON quick_replies;
CREATE POLICY quick_replies_select ON quick_replies FOR SELECT USING (is_account_member(account_id, 'agent'));
CREATE POLICY quick_replies_insert ON quick_replies FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));
CREATE POLICY quick_replies_update ON quick_replies FOR UPDATE USING (is_account_member(account_id, 'admin'));
CREATE POLICY quick_replies_delete ON quick_replies FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ------------------------------------------------------------
-- 4. Owner-only: API keys, outgoing webhooks, WhatsApp setup
-- ------------------------------------------------------------

DROP POLICY IF EXISTS api_keys_select ON api_keys;
DROP POLICY IF EXISTS api_keys_insert ON api_keys;
DROP POLICY IF EXISTS api_keys_update ON api_keys;
DROP POLICY IF EXISTS api_keys_delete ON api_keys;
CREATE POLICY api_keys_select ON api_keys FOR SELECT USING (is_account_member(account_id, 'owner'));
CREATE POLICY api_keys_insert ON api_keys FOR INSERT WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY api_keys_update ON api_keys FOR UPDATE USING (is_account_member(account_id, 'owner'));
CREATE POLICY api_keys_delete ON api_keys FOR DELETE USING (is_account_member(account_id, 'owner'));

DROP POLICY IF EXISTS webhook_endpoints_select ON webhook_endpoints;
DROP POLICY IF EXISTS webhook_endpoints_insert ON webhook_endpoints;
DROP POLICY IF EXISTS webhook_endpoints_update ON webhook_endpoints;
DROP POLICY IF EXISTS webhook_endpoints_delete ON webhook_endpoints;
CREATE POLICY webhook_endpoints_select ON webhook_endpoints FOR SELECT USING (is_account_member(account_id, 'owner'));
CREATE POLICY webhook_endpoints_insert ON webhook_endpoints FOR INSERT WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY webhook_endpoints_update ON webhook_endpoints FOR UPDATE USING (is_account_member(account_id, 'owner'));
CREATE POLICY webhook_endpoints_delete ON webhook_endpoints FOR DELETE USING (is_account_member(account_id, 'owner'));

-- whatsapp_config stays readable by members on the server (sending,
-- media and health read it with the member's session); the browser
-- data endpoint only lets non-secret columns through. Changing it is
-- the owner's.
DROP POLICY IF EXISTS whatsapp_config_insert ON whatsapp_config;
DROP POLICY IF EXISTS whatsapp_config_update ON whatsapp_config;
DROP POLICY IF EXISTS whatsapp_config_delete ON whatsapp_config;
CREATE POLICY whatsapp_config_insert ON whatsapp_config FOR INSERT WITH CHECK (is_account_member(account_id, 'owner'));
CREATE POLICY whatsapp_config_update ON whatsapp_config FOR UPDATE USING (is_account_member(account_id, 'owner'));
CREATE POLICY whatsapp_config_delete ON whatsapp_config FOR DELETE USING (is_account_member(account_id, 'owner'));

-- ------------------------------------------------------------
-- 5. Team: admins invite and manage only agents and viewers
-- ------------------------------------------------------------
DROP POLICY IF EXISTS account_invitations_modify ON account_invitations;
DROP POLICY IF EXISTS account_invitations_insert ON account_invitations;
DROP POLICY IF EXISTS account_invitations_update ON account_invitations;
DROP POLICY IF EXISTS account_invitations_delete ON account_invitations;
CREATE POLICY account_invitations_insert ON account_invitations FOR INSERT WITH CHECK (
  is_account_member(account_id, 'owner')
  OR (is_account_member(account_id, 'admin') AND role IN ('agent', 'viewer'))
);
CREATE POLICY account_invitations_update ON account_invitations FOR UPDATE USING (
  is_account_member(account_id, 'owner')
  OR (is_account_member(account_id, 'admin') AND role IN ('agent', 'viewer'))
) WITH CHECK (
  is_account_member(account_id, 'owner')
  OR (is_account_member(account_id, 'admin') AND role IN ('agent', 'viewer'))
);
CREATE POLICY account_invitations_delete ON account_invitations FOR DELETE USING (
  is_account_member(account_id, 'owner')
  OR (is_account_member(account_id, 'admin') AND role IN ('agent', 'viewer'))
);

CREATE OR REPLACE FUNCTION public.set_member_role(p_user_id uuid, p_new_role account_role_enum)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM profiles
  WHERE user_id IN (auth.uid(), p_user_id)
  ORDER BY user_id
  FOR UPDATE;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'This action requires the admin role or higher'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot change your own role'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role
  INTO v_target_account_id, v_target_role
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to demote an owner'
      USING ERRCODE = '22023';
  END IF;
  IF p_new_role = 'owner' THEN
    RAISE EXCEPTION 'Use transfer_account_ownership to promote to owner'
      USING ERRCODE = '22023';
  END IF;

  -- Admins manage agents and viewers only (070).
  IF v_caller_role = 'admin'
     AND (v_target_role NOT IN ('agent', 'viewer') OR p_new_role NOT IN ('agent', 'viewer')) THEN
    RAISE EXCEPTION 'Only the owner can change an admin'
      USING ERRCODE = '42501';
  END IF;

  UPDATE profiles
  SET account_role = p_new_role
  WHERE user_id = p_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_account_member(p_user_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  v_caller_account_id UUID;
  v_caller_role account_role_enum;
  v_target_account_id UUID;
  v_target_role account_role_enum;
  v_target_name TEXT;
  v_target_email TEXT;
  v_new_account_id UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  PERFORM 1
  FROM profiles
  WHERE user_id IN (auth.uid(), p_user_id)
  ORDER BY user_id
  FOR UPDATE;

  SELECT account_id, account_role
  INTO v_caller_account_id, v_caller_role
  FROM profiles
  WHERE user_id = auth.uid();

  IF v_caller_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no account' USING ERRCODE = '42501';
  END IF;

  IF v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'This action requires the admin role or higher'
      USING ERRCODE = '42501';
  END IF;

  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Cannot remove yourself; transfer ownership or leave the account instead'
      USING ERRCODE = '22023';
  END IF;

  SELECT account_id, account_role, full_name, email
  INTO v_target_account_id, v_target_role, v_target_name, v_target_email
  FROM profiles
  WHERE user_id = p_user_id;

  IF v_target_account_id IS NULL THEN
    RAISE EXCEPTION 'Target user not found' USING ERRCODE = '22023';
  END IF;

  IF v_target_account_id <> v_caller_account_id THEN
    RAISE EXCEPTION 'Target user is not a member of your account'
      USING ERRCODE = '42501';
  END IF;

  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'Cannot remove the account owner; transfer ownership first'
      USING ERRCODE = '22023';
  END IF;

  -- Admins remove agents and viewers only (070).
  IF v_caller_role = 'admin' AND v_target_role NOT IN ('agent', 'viewer') THEN
    RAISE EXCEPTION 'Only the owner can remove an admin'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO accounts (name, owner_user_id)
  VALUES (
    COALESCE(NULLIF(v_target_name, ''), v_target_email, 'My account'),
    p_user_id
  )
  RETURNING id INTO v_new_account_id;

  UPDATE profiles
  SET account_id = v_new_account_id,
      account_role = 'owner'
  WHERE user_id = p_user_id;

  UPDATE conversations
  SET assigned_agent_id = NULL
  WHERE account_id = v_target_account_id
    AND assigned_agent_id = p_user_id;

  RETURN v_new_account_id;
END;
$$;

-- ------------------------------------------------------------
-- 6. Functions that act on broadcasts and flows: owner/admin only
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.replace_flow_nodes(p_flow_id uuid, p_nodes jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  v_account_id UUID;
  v_cancelled INTEGER;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  IF p_nodes IS NULL OR jsonb_typeof(p_nodes) <> 'array' THEN
    RAISE EXCEPTION 'p_nodes must be a JSON array' USING ERRCODE = '22023';
  END IF;

  SELECT account_id INTO v_account_id
  FROM flows
  WHERE id = p_flow_id
  FOR UPDATE;

  IF v_account_id IS NULL OR NOT is_account_member(v_account_id, 'admin') THEN
    RAISE EXCEPTION 'Flow not found' USING ERRCODE = '42501';
  END IF;

  DELETE FROM flow_nodes WHERE flow_id = p_flow_id;

  INSERT INTO flow_nodes (flow_id, node_key, node_type, config, position_x, position_y)
  SELECT
    p_flow_id,
    n->>'node_key',
    n->>'node_type',
    COALESCE(n->'config', '{}'::jsonb),
    COALESCE((n->>'position_x')::INTEGER, 0),
    COALESCE((n->>'position_y')::INTEGER, 0)
  FROM jsonb_array_elements(p_nodes) AS n;

  UPDATE flow_runs r
  SET status = 'cancelled',
      ended_at = NOW(),
      end_reason = 'current_node_removed'
  WHERE r.flow_id = p_flow_id
    AND r.status = 'active'
    AND NOT EXISTS (
      SELECT 1 FROM flow_nodes fn
      WHERE fn.flow_id = p_flow_id
        AND fn.node_key = r.current_node_key
    );
  GET DIAGNOSTICS v_cancelled = ROW_COUNT;

  RETURN v_cancelled;
END;
$$;

CREATE OR REPLACE FUNCTION public.acquire_broadcast_delivery_lease(p_broadcast_id uuid)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  v_lease TIMESTAMPTZ;
BEGIN
  UPDATE broadcasts b
  SET delivery_lease_until = now() + INTERVAL '5 minutes'
  WHERE b.id = p_broadcast_id
    AND is_account_member(b.account_id, 'admin')
    AND (b.delivery_lease_until IS NULL OR b.delivery_lease_until < now())
    AND (b.delivery_locked_at IS NULL OR b.delivery_locked_at < now() - INTERVAL '30 minutes')
  RETURNING b.delivery_lease_until INTO v_lease;
  RETURN v_lease;
END;
$$;

CREATE OR REPLACE FUNCTION public.renew_broadcast_delivery_lease(p_broadcast_id uuid, p_held timestamp with time zone)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  v_lease TIMESTAMPTZ;
BEGIN
  UPDATE broadcasts b
  SET delivery_lease_until = now() + INTERVAL '5 minutes'
  WHERE b.id = p_broadcast_id
    AND is_account_member(b.account_id, 'admin')
    AND b.delivery_lease_until = p_held
  RETURNING b.delivery_lease_until INTO v_lease;
  RETURN v_lease;
END;
$$;

-- ------------------------------------------------------------
-- 7. Dashboard numbers follow the same visibility
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.dashboard_overview(p_days integer, p_tz text DEFAULT 'UTC'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  v_account UUID;
  v_uid UUID := auth.uid();
  v_all BOOLEAN := false;
  v_manager BOOLEAN := false;
  v_role account_role_enum;
  v_tz TEXT := 'UTC';
  v_now TIMESTAMPTZ := now();
  v_start TIMESTAMPTZ;
  v_prev_start TIMESTAMPTZ;
  v_prev_end TIMESTAMPTZ;
  v_unit TEXT;
  v_step INTERVAL;
  v_target INTEGER;
  v_attention JSONB;
  v_replies JSONB;
  v_volume JSONB;
  v_kpis JSONB;
  v_pipeline JSONB;
  v_campaigns JSONB;
  v_setup JSONB;
BEGIN
  SELECT p.account_id, p.account_role
    INTO v_account, v_role
  FROM profiles p
  WHERE p.user_id = auth.uid();

  -- Owners, admins and viewers see the whole account; agents see their
  -- own chats and deals. Broadcast and automation numbers are for
  -- owners and admins only (070).
  v_all := v_role IN ('owner', 'admin', 'viewer');
  v_manager := v_role IN ('owner', 'admin');

  IF v_account IS NULL THEN
    RAISE EXCEPTION 'caller is not a member of an account' USING ERRCODE = '42501';
  END IF;

  IF p_days IS NULL OR p_days NOT IN (1, 7, 30, 90) THEN
    RAISE EXCEPTION 'p_days must be one of 1, 7, 30, 90' USING ERRCODE = '22023';
  END IF;

  IF p_tz IS NOT NULL THEN
    BEGIN
      PERFORM v_now AT TIME ZONE p_tz;
      v_tz := p_tz;
    EXCEPTION WHEN invalid_parameter_value THEN
      v_tz := 'UTC';
    END;
  END IF;

  v_start := (date_trunc('day', v_now AT TIME ZONE v_tz) - make_interval(days => p_days - 1)) AT TIME ZONE v_tz;
  v_prev_start := v_start - make_interval(days => p_days);
  v_prev_end := v_now - make_interval(days => p_days);
  v_unit := CASE WHEN p_days = 1 THEN 'hour' ELSE 'day' END;
  v_step := CASE WHEN p_days = 1 THEN interval '1 hour' ELSE interval '1 day' END;

  SELECT a.reply_target_minutes INTO v_target FROM accounts a WHERE a.id = v_account;
  v_target := COALESCE(v_target, 5);

  WITH awaiting AS (
    SELECT
      c.id,
      c.contact_id,
      c.assigned_agent_id,
      c.last_message_text,
      c.last_inbound_at,
      (c.ai_autoreply_disabled AND c.ai_handoff_summary IS NOT NULL) AS handed_off,
      COALESCE((
        SELECT min(m.created_at)
        FROM messages m
        WHERE m.conversation_id = c.id
          AND m.sender_type = 'customer'
          AND m.created_at > COALESCE(c.last_reply_at, '-infinity'::timestamptz)
      ), c.last_inbound_at) AS waiting_since
    FROM conversations c
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid)
      AND c.status <> 'closed'
      AND c.last_inbound_at IS NOT NULL
      AND (c.last_reply_at IS NULL OR c.last_reply_at < c.last_inbound_at)
  ),
  failed AS (
    SELECT m.id, m.conversation_id, m.content_text, m.error_code, m.error_title, m.created_at,
           ct.name AS contact_name, ct.phone AS contact_phone
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    LEFT JOIN contacts ct ON ct.id = c.contact_id
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid)
      AND m.sender_type <> 'customer'
      AND m.status = 'failed'
      AND m.created_at >= v_now - interval '24 hours'
  )
  SELECT jsonb_build_object(
    'waiting', (SELECT count(*) FROM awaiting),
    'oldestWaitingSince', (SELECT min(waiting_since) FROM awaiting),
    'waitingOverTarget', (SELECT count(*) FROM awaiting WHERE waiting_since < v_now - make_interval(mins => v_target)),
    'unassigned', (
      SELECT count(*) FROM conversations c
      WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid) AND c.status = 'open' AND c.assigned_agent_id IS NULL
    ),
    'windowsClosing', (
      SELECT count(*) FROM awaiting
      WHERE last_inbound_at > v_now - interval '24 hours'
        AND last_inbound_at <= v_now - interval '22 hours'
    ),
    'failed', (SELECT count(*) FROM failed),
    'failedMessages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', f.id,
        'conversationId', f.conversation_id,
        'contactName', f.contact_name,
        'contactPhone', f.contact_phone,
        'preview', left(f.content_text, 120),
        'errorCode', f.error_code,
        'errorTitle', f.error_title,
        'at', f.created_at
      ) ORDER BY f.created_at DESC)
      FROM (SELECT * FROM failed ORDER BY created_at DESC LIMIT 10) f
    ), '[]'::jsonb),
    'queue', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'conversationId', q.id,
        'contactName', ct.name,
        'contactPhone', ct.phone,
        'avatarUrl', ct.avatar_url,
        'preview', left(q.last_message_text, 120),
        'waitingSince', q.waiting_since,
        'windowClosesAt', q.last_inbound_at + interval '24 hours',
        'assignedAgentId', q.assigned_agent_id,
        'handedOff', COALESCE(q.handed_off, false)
      ) ORDER BY q.waiting_since)
      FROM (SELECT * FROM awaiting ORDER BY waiting_since LIMIT 6) q
      LEFT JOIN contacts ct ON ct.id = q.contact_id
    ), '[]'::jsonb)
  ) INTO v_attention;

  WITH msgs AS (
    SELECT m.id, m.conversation_id, m.sender_type, m.ai_generated, m.status, m.created_at
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid)
      AND m.created_at >= v_prev_start - interval '1 day'
  ),
  streams AS (
    SELECT
      'human'::text AS kind,
      conversation_id,
      created_at,
      sender_type = 'customer' AS is_customer,
      lag(sender_type = 'customer') OVER (PARTITION BY conversation_id ORDER BY created_at, id) AS prev_customer
    FROM msgs
    WHERE sender_type = 'customer' OR (sender_type = 'agent' AND status <> 'failed')
    UNION ALL
    SELECT
      'ai'::text,
      conversation_id,
      created_at,
      sender_type = 'customer',
      lag(sender_type = 'customer') OVER (PARTITION BY conversation_id ORDER BY created_at, id)
    FROM msgs
    WHERE sender_type = 'customer' OR (ai_generated AND status <> 'failed')
  ),
  turns AS (
    SELECT
      s.kind,
      s.created_at AS asked_at,
      r.sender_id AS reply_agent,
      extract(epoch FROM r.created_at - s.created_at) / 60.0 AS minutes
    FROM streams s
    CROSS JOIN LATERAL (
      SELECT m2.sender_id, m2.created_at
      FROM messages m2
      WHERE m2.conversation_id = s.conversation_id
        AND m2.created_at > s.created_at
        AND m2.status <> 'failed'
        AND CASE WHEN s.kind = 'human' THEN m2.sender_type = 'agent' ELSE m2.ai_generated END
      ORDER BY m2.created_at, m2.id
      LIMIT 1
    ) r
    WHERE s.is_customer
      AND s.prev_customer IS NOT TRUE
      AND s.created_at >= v_prev_start
  ),
  members AS (
    SELECT p.user_id, p.full_name, p.avatar_url, p.account_role
    FROM profiles p
    WHERE p.account_id = v_account
  )
  SELECT jsonb_build_object(
    'medianHuman', (
      SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
      FROM turns WHERE kind = 'human' AND asked_at >= v_start
    ),
    'medianHumanPrevious', (
      SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
      FROM turns WHERE kind = 'human' AND asked_at >= v_prev_start AND asked_at < v_prev_end
    ),
    'team', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'userId', mb.user_id,
        'name', mb.full_name,
        'avatarUrl', mb.avatar_url,
        'role', mb.account_role,
        'presence', mp.status,
        'lastSeenAt', mp.last_seen_at,
        'open', (
          SELECT count(*) FROM conversations c
          WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid) AND c.status <> 'closed' AND c.assigned_agent_id = mb.user_id
        ),
        'replies', (
          SELECT count(*) FROM turns
          WHERE kind = 'human' AND reply_agent = mb.user_id AND asked_at >= v_start
        ),
        'medianMinutes', (
          SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
          FROM turns
          WHERE kind = 'human' AND reply_agent = mb.user_id AND asked_at >= v_start
        )
      ) ORDER BY mb.full_name NULLS LAST)
      FROM members mb
      LEFT JOIN member_presence mp ON mp.user_id = mb.user_id AND mp.account_id = v_account
    ), '[]'::jsonb),
    'ai', jsonb_build_object(
      'replies', (
        SELECT count(*)
        FROM messages m
        JOIN conversations c ON c.id = m.conversation_id
        WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid) AND m.ai_generated AND m.created_at >= v_start
      ),
      'medianMinutes', (
        SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)
        FROM turns WHERE kind = 'ai' AND asked_at >= v_start
      )
    )
  ) INTO v_replies;

  WITH buckets AS (
    SELECT b
    FROM generate_series(
      date_trunc(v_unit, v_start AT TIME ZONE v_tz),
      date_trunc(v_unit, v_now AT TIME ZONE v_tz),
      v_step
    ) AS b
  ),
  period_msgs AS (
    SELECT m.sender_type, m.created_at AT TIME ZONE v_tz AS local_at
    FROM messages m
    JOIN conversations c ON c.id = m.conversation_id
    WHERE c.account_id = v_account AND (v_all OR c.assigned_agent_id = v_uid)
      AND m.created_at >= v_start
  ),
  msg_counts AS (
    SELECT date_trunc(v_unit, local_at) AS b,
           count(*) FILTER (WHERE sender_type = 'customer') AS incoming,
           count(*) FILTER (WHERE sender_type <> 'customer') AS outgoing
    FROM period_msgs
    GROUP BY 1
  ),
  conv_counts AS (
    SELECT date_trunc(v_unit, created_at AT TIME ZONE v_tz) AS b, count(*) AS n
    FROM conversations
    WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND created_at >= v_start
    GROUP BY 1
  ),
  resolved_counts AS (
    SELECT date_trunc(v_unit, closed_at AT TIME ZONE v_tz) AS b, count(*) AS n
    FROM conversations
    WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND status = 'closed' AND closed_at >= v_start
    GROUP BY 1
  ),
  won_counts AS (
    SELECT date_trunc(v_unit, closed_at AT TIME ZONE v_tz) AS b, count(*) AS n
    FROM deals
    WHERE account_id = v_account AND (v_all OR assigned_to = v_uid OR user_id = v_uid) AND status = 'won' AND closed_at >= v_start
    GROUP BY 1
  )
  SELECT jsonb_build_object(
    'series', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        't', to_char(bk.b, 'YYYY-MM-DD"T"HH24":"MI'),
        'incoming', COALESCE(mc.incoming, 0),
        'outgoing', COALESCE(mc.outgoing, 0),
        'newConversations', COALESCE(cc.n, 0),
        'resolved', COALESCE(rc.n, 0),
        'dealsWon', COALESCE(wc.n, 0)
      ) ORDER BY bk.b)
      FROM buckets bk
      LEFT JOIN msg_counts mc ON mc.b = bk.b
      LEFT JOIN conv_counts cc ON cc.b = bk.b
      LEFT JOIN resolved_counts rc ON rc.b = bk.b
      LEFT JOIN won_counts wc ON wc.b = bk.b
    ), '[]'::jsonb),
    'hourly', (
      SELECT jsonb_agg(COALESCE(h.n, 0) ORDER BY hr.hour)
      FROM generate_series(0, 23) AS hr(hour)
      LEFT JOIN (
        SELECT extract(hour FROM local_at)::int AS hour, count(*) AS n
        FROM period_msgs
        WHERE sender_type = 'customer'
        GROUP BY 1
      ) h ON h.hour = hr.hour
    )
  ) INTO v_volume;

  SELECT jsonb_build_object(
    'newConversations', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND created_at >= v_start
    ),
    'newConversationsPrevious', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND created_at >= v_prev_start AND created_at < v_prev_end
    ),
    'resolved', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND status = 'closed' AND closed_at >= v_start
    ),
    'resolvedPrevious', (
      SELECT count(*) FROM conversations
      WHERE account_id = v_account AND (v_all OR assigned_agent_id = v_uid) AND status = 'closed' AND closed_at >= v_prev_start AND closed_at < v_prev_end
    ),
    'dealsWon', (
      SELECT count(*) FROM deals
      WHERE account_id = v_account AND (v_all OR assigned_to = v_uid OR user_id = v_uid) AND status = 'won' AND closed_at >= v_start
    ),
    'dealsWonPrevious', (
      SELECT count(*) FROM deals
      WHERE account_id = v_account AND (v_all OR assigned_to = v_uid OR user_id = v_uid) AND status = 'won' AND closed_at >= v_prev_start AND closed_at < v_prev_end
    ),
    'dealsWonValue', (
      SELECT COALESCE(sum(value), 0) FROM deals
      WHERE account_id = v_account AND (v_all OR assigned_to = v_uid OR user_id = v_uid) AND status = 'won' AND closed_at >= v_start
    ),
    'broadcastDelivered', (
      SELECT COALESCE(sum(delivered_count), 0) FROM broadcasts
      WHERE v_manager AND account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_start
    ),
    'broadcastRead', (
      SELECT COALESCE(sum(read_count), 0) FROM broadcasts
      WHERE v_manager AND account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_start
    ),
    'broadcastDeliveredPrevious', (
      SELECT COALESCE(sum(delivered_count), 0) FROM broadcasts
      WHERE v_manager AND account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_prev_start
        AND COALESCE(scheduled_at, created_at) < v_prev_end
    ),
    'broadcastReadPrevious', (
      SELECT COALESCE(sum(read_count), 0) FROM broadcasts
      WHERE v_manager AND account_id = v_account AND status IN ('sending', 'sent')
        AND COALESCE(scheduled_at, created_at) >= v_prev_start
        AND COALESCE(scheduled_at, created_at) < v_prev_end
    )
  ) INTO v_kpis;

  SELECT jsonb_build_object(
    'pipelines', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', pl.id, 'name', pl.name) ORDER BY pl.created_at, pl.id)
      FROM pipelines pl
      WHERE pl.account_id = v_account
    ), '[]'::jsonb),
    'stages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', s.id,
        'pipelineId', s.pipeline_id,
        'name', s.name,
        'color', s.color,
        'dealCount', (SELECT count(*) FROM deals d WHERE d.stage_id = s.id AND (v_all OR d.assigned_to = v_uid OR d.user_id = v_uid) AND d.status = 'open'),
        'totalValue', (SELECT COALESCE(sum(d.value), 0) FROM deals d WHERE d.stage_id = s.id AND (v_all OR d.assigned_to = v_uid OR d.user_id = v_uid) AND d.status = 'open')
      ) ORDER BY s.position, s.created_at)
      FROM pipeline_stages s
      JOIN pipelines pl ON pl.id = s.pipeline_id
      WHERE pl.account_id = v_account
    ), '[]'::jsonb),
    'stats', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'pipelineId', pl.id,
        'won', (
          SELECT count(*) FROM deals d
          WHERE d.pipeline_id = pl.id AND (v_all OR d.assigned_to = v_uid OR d.user_id = v_uid) AND d.status = 'won' AND d.closed_at >= v_start
        ),
        'lost', (
          SELECT count(*) FROM deals d
          WHERE d.pipeline_id = pl.id AND (v_all OR d.assigned_to = v_uid OR d.user_id = v_uid) AND d.status = 'lost' AND d.closed_at >= v_start
        ),
        'avgDaysToWin', (
          SELECT avg(extract(epoch FROM d.closed_at - d.created_at) / 86400.0) FROM deals d
          WHERE d.pipeline_id = pl.id AND (v_all OR d.assigned_to = v_uid OR d.user_id = v_uid) AND d.status = 'won' AND d.closed_at >= v_start
        ),
        'idleDeals', (
          SELECT count(*) FROM deals d
          WHERE d.pipeline_id = pl.id AND (v_all OR d.assigned_to = v_uid OR d.user_id = v_uid) AND d.status = 'open' AND d.updated_at < v_now - interval '7 days'
        )
      ))
      FROM pipelines pl
      WHERE pl.account_id = v_account
    ), '[]'::jsonb)
  ) INTO v_pipeline;

  SELECT jsonb_build_object(
    'latestBroadcast', (
      SELECT jsonb_build_object(
        'id', b.id,
        'name', b.name,
        'status', b.status,
        'at', COALESCE(b.scheduled_at, b.created_at),
        'recipients', b.total_recipients,
        'delivered', b.delivered_count,
        'read', b.read_count,
        'replied', b.replied_count,
        'failed', b.failed_count
      )
      FROM broadcasts b
      WHERE b.account_id = v_account AND b.status IN ('sending', 'sent', 'failed')
      ORDER BY COALESCE(b.scheduled_at, b.created_at) DESC
      LIMIT 1
    ),
    'automationRuns', (
      SELECT count(*) FROM automation_logs
      WHERE account_id = v_account AND created_at >= v_start
    ),
    'automationFailed', (
      SELECT count(*) FROM automation_logs
      WHERE account_id = v_account AND created_at >= v_start AND status = 'failed'
    ),
    'flowFailed', (
      SELECT count(*) FROM flow_runs
      WHERE account_id = v_account AND status = 'failed' AND ended_at >= v_start
    ),
    'topFailingFlow', (
      SELECT jsonb_build_object('id', f.id, 'name', f.name, 'failed', count(*))
      FROM flow_runs r
      JOIN flows f ON f.id = r.flow_id
      WHERE r.account_id = v_account AND r.status = 'failed' AND r.ended_at >= v_start
      GROUP BY f.id, f.name
      ORDER BY count(*) DESC, f.name
      LIMIT 1
    ),
    'templatesApproved', (
      SELECT count(*) FROM message_templates
      WHERE account_id = v_account AND status = 'APPROVED'
    ),
    'templatesRejected', (
      SELECT count(*) FROM message_templates
      WHERE account_id = v_account AND status = 'REJECTED'
    )
  ) INTO v_campaigns;

  IF NOT v_manager THEN
    v_campaigns := NULL;
  END IF;

  SELECT jsonb_build_object(
    'whatsappConnected', EXISTS (
      SELECT 1 FROM whatsapp_config WHERE account_id = v_account AND status = 'connected'
    ),
    'hasContacts', EXISTS (SELECT 1 FROM contacts WHERE account_id = v_account),
    'hasApprovedTemplate', EXISTS (
      SELECT 1 FROM message_templates WHERE account_id = v_account AND status = 'APPROVED'
    ),
    'memberCount', (SELECT count(*) FROM profiles WHERE account_id = v_account),
    'hasConversations', EXISTS (SELECT 1 FROM conversations WHERE account_id = v_account)
  ) INTO v_setup;

  RETURN jsonb_build_object(
    'generatedAt', v_now,
    'timeZone', v_tz,
    'days', p_days,
    'unit', v_unit,
    'periodStart', v_start,
    'previousStart', v_prev_start,
    'previousEnd', v_prev_end,
    'replyTargetMinutes', v_target,
    'attention', v_attention,
    'replies', v_replies,
    'volume', v_volume,
    'kpis', v_kpis,
    'pipeline', v_pipeline,
    'campaigns', v_campaigns,
    'setup', v_setup
  );
END;
$$;
-- ------------------------------------------------------------
-- 8. Activity log (audit_log)
--
-- One row per change: who (person and their role at the time), what
-- (action and record), the fields that changed with before/after, and
-- for server events the device and IP. Written by triggers in the same
-- transaction as the change, so a change can't happen without its
-- entry. Nobody in the app can change or delete entries: there is no
-- write grant or policy, and a trigger refuses UPDATE and refuses
-- DELETE unless the archive job (which copies rows to S3 first) has
-- set app.audit_archive for its own transaction. Deleting the whole
-- account deletes its log too.
--
-- Secrets are never logged: columns holding keys, tokens or secrets
-- show only that they changed.
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.audit_log (
  id            BIGSERIAL PRIMARY KEY,
  account_id    UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  occurred_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_user_id UUID,
  actor_name    TEXT,
  actor_role    account_role_enum,
  action        TEXT NOT NULL,
  category      TEXT NOT NULL,
  record_table  TEXT,
  record_id     TEXT,
  record_label  TEXT,
  changes       JSONB,
  ip            TEXT,
  user_agent    TEXT,
  owner_only    BOOLEAN NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS audit_log_account_time_idx
  ON public.audit_log (account_id, occurred_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS audit_log_account_actor_idx
  ON public.audit_log (account_id, actor_user_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS audit_log_account_category_idx
  ON public.audit_log (account_id, category, occurred_at DESC);

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.audit_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.audit_log TO authenticated;
GRANT SELECT, INSERT ON public.audit_log TO service_role;
REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_log FROM service_role;
REVOKE ALL ON SEQUENCE public.audit_log_id_seq FROM PUBLIC, anon, authenticated;

-- Owners read everything; admins read everything but owner-only areas
-- (API keys, AI key, WhatsApp setup, the account itself).
DROP POLICY IF EXISTS audit_log_select ON public.audit_log;
CREATE POLICY audit_log_select ON public.audit_log FOR SELECT USING (
  is_account_member(account_id, 'owner')
  OR (is_account_member(account_id, 'admin') AND NOT owner_only)
);

CREATE OR REPLACE FUNCTION public.audit_log_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Activity log entries cannot be changed' USING ERRCODE = '42501';
  END IF;
  -- Deleting a whole account removes its log with it (the cascade
  -- runs after the account row is gone); nothing else may delete.
  IF TG_OP = 'DELETE'
     AND COALESCE(current_setting('app.audit_archive', true), '') <> 'on'
     AND EXISTS (SELECT 1 FROM accounts a WHERE a.id = OLD.account_id) THEN
    RAISE EXCEPTION 'Activity log entries cannot be deleted' USING ERRCODE = '42501';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS audit_log_no_update ON public.audit_log;
CREATE TRIGGER audit_log_no_update
  BEFORE UPDATE OR DELETE ON public.audit_log
  FOR EACH ROW EXECUTE FUNCTION public.audit_log_guard();

CREATE OR REPLACE FUNCTION public.audit_log_no_truncate()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'The activity log cannot be emptied' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS audit_log_no_truncate ON public.audit_log;
CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON public.audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION public.audit_log_no_truncate();

-- The archive job's only way to remove entries: after it has copied
-- them to S3, it deletes one account's entries up to an id, older than
-- the cutoff. Only the server's own connection may call it.
CREATE OR REPLACE FUNCTION public.archive_audit_log_delete(
  p_account UUID,
  p_before TIMESTAMPTZ,
  p_max_id BIGINT
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  IF p_before > now() - interval '12 months' THEN
    RAISE EXCEPTION 'Only entries older than 12 months can be archived' USING ERRCODE = '22023';
  END IF;
  PERFORM set_config('app.audit_archive', 'on', true);
  DELETE FROM audit_log
  WHERE account_id = p_account AND occurred_at < p_before AND id <= p_max_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  PERFORM set_config('app.audit_archive', '', true);
  RETURN v_count;
END;
$$;
ALTER FUNCTION public.archive_audit_log_delete(UUID, TIMESTAMPTZ, BIGINT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.archive_audit_log_delete(UUID, TIMESTAMPTZ, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.archive_audit_log_delete(UUID, TIMESTAMPTZ, BIGINT) TO service_role;

-- AI provider and keys: only the owner changes them, also in the
-- database (admins may still change the model, prompt and replies).
-- Server code (no signed-in user) is unaffected.
CREATE OR REPLACE FUNCTION public.ai_configs_owner_keys()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF (NEW.provider IS DISTINCT FROM OLD.provider
      OR NEW.api_key IS DISTINCT FROM OLD.api_key
      OR NEW.embeddings_api_key IS DISTINCT FROM OLD.embeddings_api_key
      OR NEW.base_url IS DISTINCT FROM OLD.base_url)
     AND NOT is_account_member(NEW.account_id, 'owner') THEN
    RAISE EXCEPTION 'Only the account owner can change the AI provider and its keys'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ai_configs_owner_keys ON public.ai_configs;
CREATE TRIGGER ai_configs_owner_keys
  BEFORE UPDATE ON public.ai_configs
  FOR EACH ROW EXECUTE FUNCTION public.ai_configs_owner_keys();

-- Columns whose values never go in the log.
CREATE OR REPLACE FUNCTION public.audit_secret_column(p_col TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_col IN (
    'access_token', 'verify_token', 'waha_webhook_secret', 'api_key',
    'embeddings_api_key', 'key_hash', 'secret', 'token_hash'
  );
$$;

-- Generic row trigger.
--   TG_ARGV[0] category shown in the log (contacts, deals, ...)
--   TG_ARGV[1] column used as the record's label ('' for none)
--   TG_ARGV[2] 'owner' when only the owner may read these entries
--   TG_ARGV[3] comma list of columns to ignore (busy counters etc.);
--              an update that only touches these isn't logged
--   TG_ARGV[4] 'users' to log only changes made by a signed-in person
--              (skips the app's own background writes)
CREATE OR REPLACE FUNCTION public.audit_row_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_category TEXT := TG_ARGV[0];
  v_label_col TEXT := NULLIF(TG_ARGV[1], '');
  v_owner_only BOOLEAN := COALESCE(TG_ARGV[2], '') = 'owner';
  v_ignore TEXT[] := string_to_array(COALESCE(NULLIF(TG_ARGV[3], ''), 'updated_at'), ',');
  v_users_only BOOLEAN := COALESCE(TG_ARGV[4], '') = 'users';
  v_uid UUID := auth.uid();
  v_old JSONB;
  v_new JSONB;
  v_row JSONB;
  v_changes JSONB := '{}'::jsonb;
  v_key TEXT;
  v_account UUID;
  v_name TEXT;
  v_role account_role_enum;
  v_action TEXT;
BEGIN
  IF v_users_only AND v_uid IS NULL THEN
    RETURN NULL;
  END IF;

  v_ignore := v_ignore || ARRAY['updated_at'];

  IF TG_OP = 'INSERT' THEN
    v_action := 'create';
    v_row := to_jsonb(NEW);
    FOR v_key IN SELECT jsonb_object_keys(v_row) LOOP
      IF v_key = ANY (v_ignore) OR v_key IN ('created_at', 'account_id') THEN
        CONTINUE;
      END IF;
      IF v_row -> v_key IS NULL OR v_row -> v_key = 'null'::jsonb THEN
        CONTINUE;
      END IF;
      v_changes := v_changes || jsonb_build_object(
        v_key,
        jsonb_build_array(NULL,
          CASE WHEN audit_secret_column(v_key) THEN to_jsonb('(set)'::text) ELSE v_row -> v_key END)
      );
    END LOOP;
  ELSIF TG_OP = 'UPDATE' THEN
    v_action := 'update';
    v_old := to_jsonb(OLD);
    v_new := to_jsonb(NEW);
    v_row := v_new;
    FOR v_key IN SELECT jsonb_object_keys(v_new) LOOP
      IF v_key = ANY (v_ignore) THEN
        CONTINUE;
      END IF;
      IF (v_old -> v_key) IS DISTINCT FROM (v_new -> v_key) THEN
        v_changes := v_changes || jsonb_build_object(
          v_key,
          CASE WHEN audit_secret_column(v_key)
            THEN jsonb_build_array(to_jsonb('(hidden)'::text), to_jsonb('(changed)'::text))
            ELSE jsonb_build_array(v_old -> v_key, v_new -> v_key)
          END
        );
      END IF;
    END LOOP;
    IF v_changes = '{}'::jsonb THEN
      RETURN NULL;
    END IF;
  ELSE
    v_action := 'delete';
    v_row := to_jsonb(OLD);
    FOR v_key IN SELECT jsonb_object_keys(v_row) LOOP
      IF v_key = ANY (v_ignore) OR v_key IN ('created_at', 'account_id') THEN
        CONTINUE;
      END IF;
      IF v_row -> v_key IS NULL OR v_row -> v_key = 'null'::jsonb THEN
        CONTINUE;
      END IF;
      v_changes := v_changes || jsonb_build_object(
        v_key,
        jsonb_build_array(
          CASE WHEN audit_secret_column(v_key) THEN to_jsonb('(hidden)'::text) ELSE v_row -> v_key END,
          NULL)
      );
    END LOOP;
  END IF;

  IF TG_TABLE_NAME = 'accounts' THEN
    v_account := (v_row ->> 'id')::uuid;
  ELSE
    v_account := (v_row ->> 'account_id')::uuid;
  END IF;
  -- No entry when the account itself is being deleted (its log goes
  -- with it).
  IF v_account IS NULL
     OR NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = v_account) THEN
    RETURN NULL;
  END IF;

  IF v_uid IS NOT NULL THEN
    SELECT p.full_name, p.account_role INTO v_name, v_role
    FROM profiles p WHERE p.user_id = v_uid;
  END IF;

  INSERT INTO audit_log (
    account_id, actor_user_id, actor_name, actor_role, action, category,
    record_table, record_id, record_label, changes, owner_only
  ) VALUES (
    v_account, v_uid, v_name, v_role, v_action, v_category,
    TG_TABLE_NAME, v_row ->> 'id',
    CASE WHEN v_label_col IS NOT NULL THEN left(v_row ->> v_label_col, 200) END,
    v_changes, v_owner_only
  );

  RETURN NULL;
END;
$$;

ALTER FUNCTION public.audit_row_change() OWNER TO postgres;
ALTER FUNCTION public.audit_log_guard() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.audit_row_change() FROM PUBLIC, anon, authenticated;

-- Team changes: role moves and people joining or leaving the account.
CREATE OR REPLACE FUNCTION public.audit_profile_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_name TEXT;
  v_role account_role_enum;
BEGIN
  IF OLD.account_role IS NOT DISTINCT FROM NEW.account_role
     AND OLD.account_id IS NOT DISTINCT FROM NEW.account_id THEN
    RETURN NULL;
  END IF;

  IF v_uid IS NOT NULL THEN
    SELECT p.full_name, p.account_role INTO v_name, v_role
    FROM profiles p WHERE p.user_id = v_uid;
  END IF;

  IF OLD.account_id IS DISTINCT FROM NEW.account_id THEN
    IF OLD.account_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM accounts a WHERE a.id = OLD.account_id) THEN
      INSERT INTO audit_log (account_id, actor_user_id, actor_name, actor_role, action, category,
                             record_table, record_id, record_label, changes)
      VALUES (OLD.account_id, v_uid, v_name, v_role, 'member_left', 'team',
              'profiles', NEW.user_id::text, COALESCE(NEW.full_name, NEW.email),
              jsonb_build_object('role', jsonb_build_array(OLD.account_role, NULL)));
    END IF;
    IF NEW.account_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM accounts a WHERE a.id = NEW.account_id) THEN
      INSERT INTO audit_log (account_id, actor_user_id, actor_name, actor_role, action, category,
                             record_table, record_id, record_label, changes)
      VALUES (NEW.account_id, v_uid, v_name, v_role, 'member_joined', 'team',
              'profiles', NEW.user_id::text, COALESCE(NEW.full_name, NEW.email),
              jsonb_build_object('role', jsonb_build_array(NULL, NEW.account_role)));
    END IF;
  ELSE
    INSERT INTO audit_log (account_id, actor_user_id, actor_name, actor_role, action, category,
                           record_table, record_id, record_label, changes)
    VALUES (NEW.account_id, v_uid, v_name, v_role, 'role_changed', 'team',
            'profiles', NEW.user_id::text, COALESCE(NEW.full_name, NEW.email),
            jsonb_build_object('role', jsonb_build_array(OLD.account_role, NEW.account_role)));
  END IF;
  RETURN NULL;
END;
$$;
ALTER FUNCTION public.audit_profile_change() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.audit_profile_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS audit_profiles ON profiles;
CREATE TRIGGER audit_profiles AFTER UPDATE ON profiles
  FOR EACH ROW EXECUTE FUNCTION public.audit_profile_change();

-- Chats: only owners and admins delete a chat.
DROP POLICY IF EXISTS conversations_delete ON conversations;
CREATE POLICY conversations_delete ON conversations FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- Chats: log assignment and open/closed changes made by people, and
-- deleted chats.
DROP TRIGGER IF EXISTS audit_conversations ON conversations;
CREATE TRIGGER audit_conversations AFTER UPDATE OF assigned_agent_id, status OR DELETE ON conversations
  FOR EACH ROW EXECUTE FUNCTION public.audit_row_change(
    'chats', '', '',
    'updated_at,last_message_text,last_message_at,unread_count,ai_reply_count,ai_handoff_summary,first_inbound_at,last_inbound_at,last_reply_at,closed_at',
    'users');

-- Row triggers per table: (table, category, label column, owner-only,
-- ignored columns, users-only).
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('contacts',               'contacts',      'name',          '',      'updated_at',                                                                  ''),
    ('contact_notes',          'contacts',      'note_text',     '',      'updated_at',                                                                  'users'),
    ('deals',                  'deals',         'title',         '',      'updated_at',                                                                  ''),
    ('coaching_clients',       'clients',       'package_name',  '',      'updated_at',                                                                  ''),
    ('broadcasts',             'broadcasts',    'name',          '',      'updated_at,sent_count,delivered_count,read_count,replied_count,failed_count,delivery_locked_at,delivery_lease_until,total_recipients', ''),
    ('automations',            'automations',   'name',          '',      'updated_at,last_executed_at,execution_count',                                 ''),
    ('flows',                  'flows',         'name',          '',      'updated_at,last_executed_at,execution_count',                                 ''),
    ('message_templates',      'templates',     'name',          '',      'updated_at,quality_score',                                                    'users'),
    ('quick_replies',          'quick_replies', 'title',         '',      'updated_at',                                                                  ''),
    ('custom_fields',          'fields',        'field_name',    '',      'updated_at',                                                                  ''),
    ('tags',                   'tags',          'name',          '',      'updated_at',                                                                  ''),
    ('pipelines',              'settings',      'name',          '',      'updated_at',                                                                  'users'),
    ('checkin_forms',          'settings',      'name',          '',      'updated_at',                                                                  'users'),
    ('coach_progress_settings','settings',      '',              '',      'updated_at',                                                                  'users'),
    ('account_invitations',    'team',          'label',         '',      'updated_at',                                                                  ''),
    ('whatsapp_config',        'whatsapp',      'phone_number_id','owner','updated_at,connected_at,subscribed_apps_at,last_registration_error',          ''),
    ('ai_configs',             'ai',            'provider',      '',      'updated_at',                                                                  ''),
    ('ai_knowledge_documents', 'ai',            'title',         '',      'updated_at',                                                                  ''),
    ('api_keys',               'api',           'name',          'owner', 'updated_at,last_used_at',                                                     ''),
    ('webhook_endpoints',      'api',           'url',           'owner', 'updated_at,failure_count,last_delivery_at',                                   ''),
    ('accounts',               'settings',      'name',          '',      'updated_at',                                                                  '')
  ) AS t(tbl, category, label_col, owner_only, ignore_cols, users_only)
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS audit_%1$s ON public.%1$I', r.tbl);
    EXECUTE format(
      'CREATE TRIGGER audit_%1$s AFTER INSERT OR UPDATE OR DELETE ON public.%1$I '
      'FOR EACH ROW EXECUTE FUNCTION public.audit_row_change(%2$L, %3$L, %4$L, %5$L, %6$L)',
      r.tbl, r.category, r.label_col, r.owner_only, r.ignore_cols, r.users_only);
  END LOOP;
END;
$$;
