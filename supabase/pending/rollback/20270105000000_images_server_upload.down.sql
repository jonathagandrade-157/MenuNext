-- Reverte 20270105000000_images_server_upload.sql: o OWNER volta a enviar e substituir arquivo com a própria sessão.

drop policy if exists restaurant_assets_insert_owner on storage.objects;
create policy restaurant_assets_insert_owner on storage.objects
  for insert to authenticated
  with check (bucket_id = 'restaurant-assets' and public.is_restaurant_owner(public.storage_path_restaurant_id(name)));
drop policy if exists restaurant_assets_update_owner on storage.objects;
create policy restaurant_assets_update_owner on storage.objects
  for update to authenticated
  using (bucket_id = 'restaurant-assets' and public.is_restaurant_owner(public.storage_path_restaurant_id(name)))
  with check (bucket_id = 'restaurant-assets' and public.is_restaurant_owner(public.storage_path_restaurant_id(name)));
