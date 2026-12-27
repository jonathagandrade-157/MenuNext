-- Reverte 20270107000000_staff_restaurant_read.sql: remove a função de leitura da equipe.

drop function if exists public.get_my_staff_restaurant();
