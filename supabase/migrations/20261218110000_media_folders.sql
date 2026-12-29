-- Mediabibliotek: foldrar.
-- Utbildare får en egen folder `instructors/<user_id>/` i bucketen `media` (id:t, inte namnet, ligger i
-- sökvägen). Där får utbildaren lista, ladda upp, uppdatera och radera, även i undermappar. Utanför foldern
-- har utbildaren inga rättigheter, bortsett från att radera egna äldre filer i roten (nedan). Admin är orörd
-- (alla admin-policyer lämnas som de är) och ser och hanterar allt.
--
-- Ridå, inte åtkomstkontroll för läsning: bucketen är publik, så den som har en fil-URL kan hämta filen.
-- Foldrarna styr bara vem som listar, laddar upp och raderar.
--
-- Aktiv roll krävs: is_instructor() är sant för utbildare ELLER admin (profiles.is_instructor OR is_admin),
-- och falskt för en indragen roll (set_instructor(x, false)). Foldern ligger kvar efter indragen roll, men
-- utbildaren kommer inte åt den; admin gör det. För admin spelar utvidgningen ingen roll, eftersom admin redan
-- får allt via de egna policyerna, men admin träffas av samma sökvägsbegränsning här (bara egen folder).
--
-- Platshållaren `.emptyFolderPlaceholder` (som Supabase själv använder) håller en tom folder vid liv. Den har
-- ingen filändelse, så den släpps igenom uttryckligen, men bara som text/plain.
-- Filändelse- och mimetypelistan är densamma som i 20261127110000 och ALLOWED_EXTENSIONS i
-- src/lib/courseExport/assets.ts: håll i synk.
-- Sökvägen får inte innehålla `..` eller `//`.

-- Den gamla policyn lät en utbildare ladda upp var som helst i bucketen.
DROP POLICY IF EXISTS "Utbildare kan ladda upp" ON storage.objects;
DROP POLICY IF EXISTS "Utbildare listar egen folder" ON storage.objects;
DROP POLICY IF EXISTS "Utbildare laddar upp i egen folder" ON storage.objects;
DROP POLICY IF EXISTS "Utbildare uppdaterar i egen folder" ON storage.objects;
DROP POLICY IF EXISTS "Utbildare raderar i egen folder" ON storage.objects;

CREATE POLICY "Utbildare listar egen folder" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'media'
    AND (SELECT public.is_instructor())
    AND (storage.foldername(name))[1] = 'instructors'
    AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
  );

CREATE POLICY "Utbildare laddar upp i egen folder" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'media'
    AND (SELECT public.is_instructor())
    AND (storage.foldername(name))[1] = 'instructors'
    AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
    AND position('..' in name) = 0
    AND position('//' in name) = 0
    AND (
      (
        lower(name) ~ '\.(jpe?g|png|gif|webp|avif|pdf|mp3|m4a|wav|ogg|txt|csv|docx?|xlsx?|pptx?|od[tsp])$'
        AND (
          lower(trim(split_part(metadata->>'mimetype', ';', 1))) IN (
            'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'application/pdf',
            'text/plain', 'text/csv',
            'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'application/vnd.ms-excel',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'application/vnd.ms-powerpoint',
            'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            'application/vnd.oasis.opendocument.text',
            'application/vnd.oasis.opendocument.spreadsheet',
            'application/vnd.oasis.opendocument.presentation'
          )
          OR lower(trim(split_part(metadata->>'mimetype', ';', 1))) ~ '^audio/[a-z0-9.+-]+$'
        )
      )
      OR (
        name ~ '/\.emptyFolderPlaceholder$'
        AND lower(trim(split_part(metadata->>'mimetype', ';', 1))) = 'text/plain'
      )
    )
  );

-- UPDATE (t.ex. upsert): samma sökväg och samma filtyper före och efter.
CREATE POLICY "Utbildare uppdaterar i egen folder" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'media'
    AND (SELECT public.is_instructor())
    AND (storage.foldername(name))[1] = 'instructors'
    AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
  )
  WITH CHECK (
    bucket_id = 'media'
    AND (SELECT public.is_instructor())
    AND (storage.foldername(name))[1] = 'instructors'
    AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
    AND position('..' in name) = 0
    AND position('//' in name) = 0
    AND (
      (
        lower(name) ~ '\.(jpe?g|png|gif|webp|avif|pdf|mp3|m4a|wav|ogg|txt|csv|docx?|xlsx?|pptx?|od[tsp])$'
        AND (
          lower(trim(split_part(metadata->>'mimetype', ';', 1))) IN (
            'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'application/pdf',
            'text/plain', 'text/csv',
            'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'application/vnd.ms-excel',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'application/vnd.ms-powerpoint',
            'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            'application/vnd.oasis.opendocument.text',
            'application/vnd.oasis.opendocument.spreadsheet',
            'application/vnd.oasis.opendocument.presentation'
          )
          OR lower(trim(split_part(metadata->>'mimetype', ';', 1))) ~ '^audio/[a-z0-9.+-]+$'
        )
      )
      OR (
        name ~ '/\.emptyFolderPlaceholder$'
        AND lower(trim(split_part(metadata->>'mimetype', ';', 1))) = 'text/plain'
      )
    )
  );

CREATE POLICY "Utbildare raderar i egen folder" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'media'
    AND (SELECT public.is_instructor())
    AND (storage.foldername(name))[1] = 'instructors'
    AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
  );

-- "Utbildare kan radera egna filer" (DELETE på objekt som utbildaren själv äger, var som helst) lämnas
-- orörd: den låter utbildaren städa filer som laddades upp i roten före foldrarna.

INSERT INTO public.admin_settings (key, value) VALUES ('schema_version', '20261218110000')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
