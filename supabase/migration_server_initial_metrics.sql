-- ============================================================================
-- ServerRadar: Mevcut sunuculara bir defaya mahsus başlangıç oy ve gösterim
-- sayılarının atanması (Supabase / PostgreSQL).
-- Mevcut gerçek oy (>= 496) ve gösterim (>= 1554) verilerini korur; her sunucuya
-- birbirinden farklı, makul başlangıç değerleri atar.
-- ============================================================================

DO $$
DECLARE
  rec RECORD;
  cand_votes INT;
  cand_views INT;
  min_views INT;
  used_votes INT[] := ARRAY[]::INT[];
  used_views INT[] := ARRAY[]::INT[];
BEGIN
  SELECT COALESCE(array_agg(votes), ARRAY[]::INT[])
    INTO used_votes
    FROM public.servers
   WHERE votes >= 496;

  SELECT COALESCE(array_agg(detail_views), ARRAY[]::INT[])
    INTO used_views
    FROM public.servers
   WHERE detail_views >= 1554;

  FOR rec IN
    SELECT id, COALESCE(votes, 0) AS cur_votes, COALESCE(detail_views, 0) AS cur_views
      FROM public.servers
     ORDER BY id ASC
  LOOP
    cand_votes := rec.cur_votes;
    IF cand_votes < 496 THEN
      LOOP
        cand_votes := 496 + floor(random() * (1380 - 496 + 1))::INT + GREATEST(0, rec.cur_votes);
        EXIT WHEN NOT (cand_votes = ANY(used_votes)) AND (cand_votes % 50 <> 0);
      END LOOP;
      used_votes := array_append(used_votes, cand_votes);
    END IF;

    cand_views := rec.cur_views;
    IF cand_views < 1554 THEN
      min_views := GREATEST(1554, LEAST(3400, cand_votes * 2 + 180));
      LOOP
        cand_views := min_views + floor(random() * (GREATEST(4850, min_views + 900) - min_views + 1))::INT + GREATEST(0, rec.cur_views);
        EXIT WHEN NOT (cand_views = ANY(used_views)) AND (cand_views % 50 <> 0);
      END LOOP;
      used_views := array_append(used_views, cand_views);
    END IF;

    IF cand_votes <> rec.cur_votes OR cand_views <> rec.cur_views THEN
      UPDATE public.servers
         SET votes = cand_votes,
             detail_views = cand_views
       WHERE id = rec.id;
    END IF;
  END LOOP;
END $$;
