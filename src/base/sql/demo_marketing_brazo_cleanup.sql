-- Demo data · Marketing analytics for the Brazo tenant (2026-12-03) — HOW TO REMOVE IT
-- Not a migration. The demo rows carry ids that start with:
--   de5eed01 campaigns (+ their sends and events, by cascade)   de5eed02 lists (+ members)
--   de5eed03 templates                                          de5eed04 workflows (+ runs, workflow events, workflow sends)
-- Tenant 076c824d-a676-48d3-960c-043271617108 (Brazo). Run only if you want the demo gone.
begin;
delete from tracking_tasks where external_ref like 'mk-wf:de5eed04%';
delete from mk_workflows where id::text like 'de5eed04%';
delete from marketing_campaigns where id::text like 'de5eed01%';
delete from marketing_lists where id::text like 'de5eed02%';
delete from mk_templates where id::text like 'de5eed03%';
-- the 196 demo unsubscribes (Brazo had none before; source 'link', no author)
delete from marketing_unsubscribes where tenant_id = '076c824d-a676-48d3-960c-043271617108' and source = 'link' and created_by is null and created_at < '2026-12-03';
commit;
